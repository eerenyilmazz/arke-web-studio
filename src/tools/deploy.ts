import { cloudflareAccountStatus, readClientSecrets } from "../lib/core/accounts.js";
import {
  APP_ENTRY,
  type AppDeployContext,
  type AppPlan,
  appPlanFor,
  assertSecrets,
  appWranglerConfig,
  ensureResources,
  isAppSite,
  migrate,
  pushSecrets,
  readProductRecord,
  readResources,
  type Runner,
  type Target,
} from "../deploy/app.js";
import { PRODUCTS } from "../products/registry.js";
import { sellerFacts } from "../lib/client/seller.js";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FACTORY_ROOT, type FactoryConfig } from "../config.js";
import { type Approval, approvalState, type ApprovalKind } from "../lib/client/approvals.js";
import { paymentSetupFor, takesPayments } from "../lib/client/payment-test.js";
import { type PaymentConfig, paymentConfig, paymentSecrets, paymentVars } from "../lib/client/payment-keys.js";
import { loadValidClient, type BuildRecord, type DeployRecord } from "../lib/client/client.js";
import { FactoryError } from "../lib/core/errors.js";
import { run } from "../lib/core/exec.js";
import { dirHash, readJsonIfExists, writeJson, writeText } from "../lib/core/files.js";
import { assertSlug } from "../lib/core/paths.js";
import { effectiveFormAction } from "../lib/site/form.js";
import { preparePublishDir } from "../deploy/publish-dir.js";
import { WRANGLER_COMPAT_DATE, PREVIEW_SUFFIX, DEPLOYS_FILE, clientEnvPrefix, cloudflareCredentials, formActionUrl } from "./shared.js";

export async function deploy(
  factory: FactoryConfig,
  args: {
    slug: string;
    target: "preview" | "production";
    dryRun?: boolean;
    allowDestructive?: boolean;
    log?: (line: string) => void;
    runner?: Runner;
    retryDelayMs?: number;
  },
) {
  const { paths, config } = loadValidClient(factory, assertSlug(args.slug));
  const build = readJsonIfExists(paths.buildRecord) as BuildRecord | undefined;
  const { hash, valid } = approvalState(paths.root, paths.approvals, build?.distHash ?? null, paymentSetupFor(paths, config.slug));

  const payments = takesPayments(paths) ? paymentConfig(config.slug) : null;
  const blockers = deployBlockers(args.target, build, hash, valid, () => dirHash(paths.distDir), payments ? { payments } : {});
  if (blockers.length > 0) {
    throw new FactoryError(
      `Deploy blocked:\n- ${blockers.join("\n- ")}`,
      "Approvals are given by the operator in a terminal. Never try to create them yourself.",
    );
  }

  const baseWorker = baseWorkerName(config);
  const workerName = args.target === "preview" ? `${baseWorker}${PREVIEW_SUFFIX}` : baseWorker;
  const routes = args.target === "production" && config.site.domain ? [{ pattern: config.site.domain, custom_domain: true }] : undefined;
  const product = readProductRecord(paths);
  const app = isAppSite(product);
  if (app && !existsSync(path.join(paths.root, APP_ENTRY)))
    throw new FactoryError(
      `${APP_ENTRY} is missing: this ${PRODUCTS[product.product].name} site has no app code yet.`,
      "The factory installs its parts first (panel).",
    );
  const siteUrl = args.target === "production" ? liveAddress(paths.factoryDir, config.site.domain) : null;
  const assetsDir = preparePublishDir(paths.root, paths.distDir, { target: args.target, app, formAction: effectiveFormAction(paths.factoryDir), siteUrl });
  if (!app) writeWranglerConfig(paths.wranglerConfig, workerName, routes, assetsDir);

  const creds = cloudflareCredentials(config.hosting.model, config.slug);
  if (!args.dryRun && !creds) {
    throw new FactoryError(
      `No Cloudflare credentials for hosting model "${config.hosting.model}".`,
      config.hosting.model === "managed"
        ? "Add your Cloudflare account in the panel (Ayarlar → Hesabım), or set ARKE_CF_MANAGED_API_TOKEN and ARKE_CF_MANAGED_ACCOUNT_ID."
        : `Set ${clientEnvPrefix(config.slug)}API_TOKEN and ${clientEnvPrefix(config.slug)}ACCOUNT_ID in the MCP server environment.`,
    );
  }

  const wranglerJs = path.join(FACTORY_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  if (!existsSync(wranglerJs)) throw new FactoryError("wrangler is not installed.", "Run npm install in the factory folder.");
  const runner = args.runner ?? run;
  if (app) {
    const plan = appPlanFor(PRODUCTS[product.product], product, config.business.country, sellerFacts(config as unknown as Record<string, unknown>));
    let resources = readResources(paths)[args.target] ?? {};
    if (!args.dryRun && creds) {
      const ctx: AppDeployContext = {
        paths,
        slug: config.slug,
        target: args.target,
        plan,
        run: runner,
        wranglerJs,
        env: { CLOUDFLARE_API_TOKEN: creds.token, CLOUDFLARE_ACCOUNT_ID: creds.accountId, WRANGLER_SEND_METRICS: "false" },
        token: creds.token,
        timeoutMs: factory.limits.deployTimeoutMs,
        log: args.log ?? (() => undefined),
      };
      const secrets = paymentSecrets(readClientSecrets(config.slug), payments ?? { provider: null, keys: { test: null, live: null } }, args.target);
      assertSecrets(plan, secrets);
      resources = await ensureResources(ctx);
      await migrate(ctx, resources, args.allowDestructive === true);
      writeAppWranglerConfig(paths.wranglerConfig, workerName, routes, plan, resources, assetsDir, payments ? paymentVars(payments, args.target) : {});
      await pushSecrets(ctx, workerName, secrets);
    } else {
      writeAppWranglerConfig(paths.wranglerConfig, workerName, routes, plan, resources, assetsDir, payments ? paymentVars(payments, args.target) : {});
    }
  }
  const wranglerArgs = [wranglerJs, "deploy", ...(args.dryRun ? ["--dry-run"] : [])];
  const opts = { cwd: paths.root, timeoutMs: factory.limits.deployTimeoutMs, env: wranglerEnv(creds), secrets: creds ? [creds.token] : [] };
  const publish = () => runner(process.execPath, wranglerArgs, opts);
  const res = await withOneRetry(publish, args.log, args.retryDelayMs ?? DEPLOY_RETRY_DELAY_MS);
  const output = `${res.stdout}\n${res.stderr}`;
  if (res.code !== 0) throw new FactoryError(`wrangler exited with ${res.code}:\n${output.slice(-1500)}`, "See docs/runbook in README: deploy failed.");

  const url = output.match(/https:\/\/[a-z0-9.-]+\.workers\.dev[^\s]*/i)?.[0] ?? null;
  if (!args.dryRun)
    recordDeploy(paths, { hash, at: new Date().toISOString(), target: args.target, url }, url ?? (routes ? `https://${config.site.domain}` : null));
  return {
    target: args.target,
    dryRun: Boolean(args.dryRun),
    worker: workerName,
    url,
    customDomain: routes ? config.site.domain : null,
    outputTail: args.dryRun || url === null ? output.slice(-1200) : undefined,
    next:
      args.target === "preview"
        ? "Send the preview URL to the operator for the client. After the client's OK, the operator gives the production approval."
        : routes
          ? "Check the custom domain loads over HTTPS. DNS for the domain must be on Cloudflare."
          : `Live on workers.dev. Connect the domain once DNS is on Cloudflare (set site.domain, rebuild, deploy).${siteUrl ? "" : " sitemap.xml is added from the next publish, now that the address is known."}`,
  };
}

function wranglerEnv(creds: { token: string; accountId: string } | null): Record<string, string> {
  return creds
    ? { CLOUDFLARE_API_TOKEN: creds.token, CLOUDFLARE_ACCOUNT_ID: creds.accountId, WRANGLER_SEND_METRICS: "false" }
    : { WRANGLER_SEND_METRICS: "false" };
}

const DEPLOY_RETRY_DELAY_MS = 5_000;
const TRANSIENT_DEPLOY =
  /asset upload|upload(?:ing)? (?:failed|error)|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|fetch failed|timed? ?out|\b(?:500|502|503|504)\b|Internal Server Error|Service Unavailable/i;
const PERMANENT_DEPLOY = /Authentication|10000|\b(?:401|403)\b|Invalid (?:token|config)/i;

export function isTransientDeployError(output: string): boolean {
  return TRANSIENT_DEPLOY.test(output) && !PERMANENT_DEPLOY.test(output);
}

async function withOneRetry<R extends { code: number | null; stdout: string; stderr: string }>(
  publish: () => Promise<R>,
  log: ((line: string) => void) | undefined,
  delayMs: number,
): Promise<R> {
  const first = await publish();
  if (first.code === 0 || !isTransientDeployError(`${first.stdout}\n${first.stderr}`)) return first;
  log?.("Cloudflare'e yükleme geçici bir hatayla kesildi; bir kez daha deneniyor.");
  await new Promise((r) => setTimeout(r, delayMs));
  return publish();
}

export function deployBlockers(
  target: "preview" | "production",
  build: BuildRecord | undefined,
  hash: string,
  valid: Readonly<Partial<Record<ApprovalKind, unknown>>>,
  currentDistHash: () => string | null,
  opts: { readonly payments?: PaymentConfig } = {},
): string[] {
  const blockers: string[] = [];
  if (!build || build.hash !== hash) blockers.push("No build for the current content. Run build_site.");
  else if (!build.passed) blockers.push("Last build failed its checks. See quality-report.md.");
  else if (!build.distHash || currentDistHash() !== build.distHash) {
    blockers.push("dist/ is not the output of the last build (changed or rebuilt elsewhere). Run build_site; visual approval is needed again.");
  }
  if (!valid.content) blockers.push("Missing content approval (npm run approve -- <slug> content).");
  if (!valid.visual) blockers.push("Missing visual approval for this build output (npm run approve -- <slug> visual).");
  if (target === "production" && !valid.production) blockers.push("Missing production approval (npm run approve -- <slug> production).");
  if (target === "production" && opts.payments) {
    const { provider, keys } = opts.payments;
    const payment = valid.payment as Approval | null | undefined;
    if (!provider) blockers.push("No payment provider is chosen for this shop (panel → client → Uygulama → Ödeme).");
    else if (!keys.live) blockers.push("The shop's live payment keys are missing (panel → client → Uygulama → Ödeme).");
    if (!payment)
      blockers.push(
        "Missing payment test approval: place a test order on the preview, pay it in test mode, then approve it in the panel (Yayın → Ödeme testi).",
      );
    else if (provider && payment.payment?.provider !== provider)
      blockers.push(`The payment test was made with "${payment.payment?.provider}", not with the shop's provider "${provider}". Test again on the preview.`);
  }
  return blockers;
}

function writeWranglerConfig(
  file: string,
  workerName: string,
  routes: Array<{ pattern: string; custom_domain: boolean }> | undefined,
  assetsDir: string,
): void {
  const config = {
    name: workerName,
    compatibility_date: WRANGLER_COMPAT_DATE,
    assets: { directory: assetsDir, not_found_handling: "404-page" },
    ...(routes ? { routes } : {}),
  };
  writeText(file, `${JSON.stringify(config, null, 2)}\n`);
}

function writeAppWranglerConfig(
  file: string,
  workerName: string,
  routes: Array<{ pattern: string; custom_domain: boolean }> | undefined,
  plan: AppPlan,
  resources: ReturnType<typeof readResources>[Target],
  assetsDir: string,
  paymentVars: Readonly<Record<string, string>>,
): void {
  const config = appWranglerConfig({
    workerName,
    compatibilityDate: WRANGLER_COMPAT_DATE,
    ...(routes ? { routes } : {}),
    plan,
    resources: resources ?? {},
    assetsDir,
    paymentVars,
  });
  writeText(file, `${JSON.stringify(config, null, 2)}\n`);
}

export function liveAddress(factoryDir: string, domain: string | null | undefined): string | null {
  if (domain) return `https://${domain}`;
  const deploys = readJsonIfExists(path.join(factoryDir, DEPLOYS_FILE)) as { production?: { url?: unknown } } | undefined;
  const url = deploys?.production?.url;
  return typeof url === "string" && /^https:\/\/[a-z0-9.-]+\.workers\.dev\/?$/i.test(url) ? url.replace(/\/+$/, "") : null;
}

function recordDeploy(paths: { lastDeploy: string; factoryDir: string }, record: DeployRecord, address: string | null): void {
  writeJson(paths.lastDeploy, record);
  const deploysFile = path.join(paths.factoryDir, DEPLOYS_FILE);
  const deploys = (readJsonIfExists(deploysFile) as Record<string, unknown> | undefined) ?? {};
  writeJson(deploysFile, { ...deploys, [record.target]: { url: address, at: record.at, hash: record.hash } });
}

export function baseWorkerName(config: { slug: string; hosting: { workerName?: string | null } }): string {
  return config.hosting.workerName ?? `${WORKER_PREFIX}${config.slug}`;
}
const WORKER_PREFIX = "arke-";

function workerFor(config: { slug: string; hosting: { workerName?: string | null } }, target: "preview" | "production"): string {
  const base = baseWorkerName(config);
  return target === "preview" ? `${base}${PREVIEW_SUFFIX}` : base;
}

async function wranglerOnWorker(
  factory: FactoryConfig,
  config: { slug: string; hosting: { model: "managed" | "client" } },
  args: readonly string[],
  runner: typeof run,
): Promise<{ code: number | null; output: string }> {
  const creds = cloudflareCredentials(config.hosting.model, config.slug);
  if (!creds) {
    throw new FactoryError(
      `No Cloudflare credentials for hosting model "${config.hosting.model}".`,
      config.hosting.model === "managed"
        ? "Add your Cloudflare account in the panel (Ayarlar → Hesabım), or set ARKE_CF_MANAGED_API_TOKEN and ARKE_CF_MANAGED_ACCOUNT_ID."
        : `Set ${clientEnvPrefix(config.slug)}API_TOKEN and ${clientEnvPrefix(config.slug)}ACCOUNT_ID before starting the panel.`,
    );
  }
  const wranglerJs = path.join(FACTORY_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  if (!existsSync(wranglerJs)) throw new FactoryError("wrangler is not installed.", "Run npm install in the factory folder.");
  const cwd = mkdtempSync(path.join(os.tmpdir(), "arke-wrangler-"));
  try {
    const res = await runner(process.execPath, [wranglerJs, ...args], {
      cwd,
      timeoutMs: factory.limits.deployTimeoutMs,
      env: { CLOUDFLARE_API_TOKEN: creds.token, CLOUDFLARE_ACCOUNT_ID: creds.accountId, WRANGLER_SEND_METRICS: "false" },
      secrets: [creds.token],
    });
    return { code: res.code, output: `${res.stdout}\n${res.stderr}` };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function undeploy(factory: FactoryConfig, args: { slug: string; target: "preview" | "production" }, runner: typeof run = run) {
  const { paths, config } = loadValidClient(factory, assertSlug(args.slug));
  const workerName = workerFor(config, args.target);
  const { code, output } = await wranglerOnWorker(factory, config, ["delete", workerName, "--force"], runner);
  const missing = /10007|does not exist|not found/i.test(output);
  if (code !== 0 && !missing) throw new FactoryError(`wrangler exited with ${code}:\n${output.slice(-1500)}`, "Check the token has Workers Scripts: Edit.");
  const last = readJsonIfExists(paths.lastDeploy) as DeployRecord | undefined;
  if (last?.target === args.target) rmSync(paths.lastDeploy, { force: true });
  const deploysFile = path.join(paths.factoryDir, DEPLOYS_FILE);
  const deploys = readJsonIfExists(deploysFile) as Record<string, unknown> | undefined;
  if (deploys && args.target in deploys) {
    delete deploys[args.target];
    writeJson(deploysFile, deploys);
  }
  return { target: args.target, worker: workerName, alreadyRemoved: code !== 0 && missing };
}

export async function rollback(factory: FactoryConfig, args: { slug: string; target: "preview" | "production"; by: string }, runner: typeof run = run) {
  const { paths, config } = loadValidClient(factory, assertSlug(args.slug));
  const workerName = workerFor(config, args.target);
  const message = `Arke Web Studio: rolled back by ${args.by}`.slice(0, 100);
  const { code, output } = await wranglerOnWorker(factory, config, ["rollback", "--name", workerName, "--message", message, "--yes"], runner);
  if (code !== 0) {
    const hint = /no previous|only one|at least two|cannot rollback/i.test(output)
      ? "There is no earlier version of this site on Cloudflare to go back to."
      : "Check the token has Workers Scripts: Edit.";
    throw new FactoryError(`wrangler exited with ${code}:\n${output.slice(-1500)}`, hint);
  }
  const deploysFile = path.join(paths.factoryDir, DEPLOYS_FILE);
  const deploys = (readJsonIfExists(deploysFile) as Record<string, Record<string, unknown>> | undefined) ?? {};
  const at = new Date().toISOString();
  writeJson(deploysFile, { ...deploys, [args.target]: { ...(deploys[args.target] ?? {}), rolledBackAt: at, rolledBackBy: args.by } });
  return { target: args.target, worker: workerName, at };
}

export function cloudflareStatus() {
  const wranglerJs = path.join(FACTORY_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  const account = cloudflareAccountStatus();
  return {
    managed: { token: account.configured, accountId: account.configured },
    account,
    wrangler: existsSync(wranglerJs),
    formAction: formActionUrl() !== null,
  };
}

export async function cloudflareTest(factory: FactoryConfig, given: { token: string; accountId: string } | null = null) {
  const creds = given ?? cloudflareCredentials("managed", "x");
  if (!creds) return { ok: false, message: "Token ya da hesap kimliği tanımlı değil." };
  const wranglerJs = path.join(FACTORY_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  if (!existsSync(wranglerJs)) return { ok: false, message: "wrangler kurulu değil (npm install)." };
  const res = await run(process.execPath, [wranglerJs, "whoami"], {
    cwd: FACTORY_ROOT,
    timeoutMs: Math.min(factory.limits.deployTimeoutMs, 60_000),
    env: { CLOUDFLARE_API_TOKEN: creds.token, CLOUDFLARE_ACCOUNT_ID: creds.accountId, WRANGLER_SEND_METRICS: "false" },
    secrets: [creds.token],
  });
  const out = `${res.stdout}\n${res.stderr}`;
  if (res.code !== 0)
    return { ok: false, message: /Authentication|10000|Invalid/i.test(out) ? "Token geçersiz ya da yetkisi eksik." : "Cloudflare'e bağlanılamadı." };
  return { ok: true, message: "Bağlantı çalışıyor." };
}
