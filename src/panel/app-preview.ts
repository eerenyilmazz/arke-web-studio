import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT, type FactoryConfig } from "../config.js";
import { APP_ENTRY, appPlanFor, appWranglerConfig, isAppSite, MIGRATIONS_DIR, readProductRecord, type Runner } from "../deploy/app.js";
import { preparePublishDir } from "../deploy/publish-dir.js";
import { loadValidClient } from "../lib/client/client.js";
import { sellerFacts } from "../lib/client/seller.js";
import { localPreviewDir, readClientSecrets } from "../lib/core/accounts.js";
import { run } from "../lib/core/exec.js";
import { contentHash, dirHash } from "../lib/core/files.js";
import { assertSlug } from "../lib/core/paths.js";
import { effectiveFormAction } from "../lib/site/form.js";
import { PRODUCTS } from "../products/registry.js";
import { WRANGLER_COMPAT_DATE } from "../tools/shared.js";

const LOCAL_DB = "local-preview";
const LOCAL_DB_ID = "00000000-0000-0000-0000-000000000000";
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 500;
const MIGRATE_TIMEOUT_MS = 120_000;
const DEV_SECRETS = ["ADMIN_PASSWORD_HASH", "SESSION_SECRET"] as const;

export type SpawnLike = (command: string, args: readonly string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => Pick<ChildProcess, "kill" | "on">;

export interface AppPreviewOptions {
  readonly port: number;
  readonly run?: Runner;
  readonly spawn?: SpawnLike;
  readonly ready?: (url: string) => Promise<boolean>;
  readonly wranglerJs?: string;
  readonly readyTimeoutMs?: number;
}

export type AppPreviewResult = { readonly app: true; readonly url: string; readonly adminPassword: boolean } | { readonly app: false; readonly reason: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function answers(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return r.status < 500;
  } catch {
    return false;
  }
}

export class AppPreview {
  private child: Pick<ChildProcess, "kill" | "on"> | null = null;
  private running: { slug: string; hash: string } | null = null;

  constructor(private readonly opts: AppPreviewOptions) {}

  get url(): string {
    return `http://127.0.0.1:${this.opts.port}/`;
  }

  isApp(factory: FactoryConfig, slug: string): boolean {
    try {
      const { paths } = loadValidClient(factory, assertSlug(slug));
      return isAppSite(readProductRecord(paths)) && existsSync(path.join(paths.root, APP_ENTRY));
    } catch {
      return false;
    }
  }

  async show(factory: FactoryConfig, slug: string): Promise<AppPreviewResult> {
    const s = assertSlug(slug);
    const { paths, config } = loadValidClient(factory, s);
    const secrets = readClientSecrets(s);
    const adminPassword = Boolean(secrets.ADMIN_PASSWORD_HASH);
    const hash = `${contentHash(paths.root)}:${dirHash(paths.distDir)}`;
    if (this.running?.slug === s && this.running.hash === hash) return { app: true, url: this.url, adminPassword };
    this.stop();
    const wranglerJs = this.opts.wranglerJs ?? path.join(FACTORY_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
    if (!existsSync(wranglerJs)) return { app: false, reason: "wrangler kurulu değil (npm install)." };

    const dir = localPreviewDir(s);
    const persist = path.join(dir, "state");
    mkdirSync(persist, { recursive: true });
    const { configFile, database } = writeLocalSetup(dir, paths, config, s, secrets);
    const env = { WRANGLER_SEND_METRICS: "false", CI: "1" };
    const local = ["--config", configFile, "--persist-to", persist];
    if (database) {
      const migrated = await (this.opts.run ?? run)(process.execPath, [wranglerJs, "d1", "migrations", "apply", LOCAL_DB, "--local", ...local], {
        cwd: dir,
        timeoutMs: MIGRATE_TIMEOUT_MS,
        env,
      });
      if (migrated.code !== 0) return { app: false, reason: "Mağazanın deneme veritabanı bu bilgisayarda kurulamadı." };
    }
    return this.startDev(wranglerJs, dir, local, env, s, hash, adminPassword);
  }

  private async startDev(
    wranglerJs: string,
    dir: string,
    local: readonly string[],
    env: Readonly<Record<string, string>>,
    s: string,
    hash: string,
    adminPassword: boolean,
  ): Promise<AppPreviewResult> {
    const spawn = this.opts.spawn ?? ((cmd, args, o) => nodeSpawn(cmd, [...args], { ...o, stdio: "ignore" }));
    const child = spawn(
      process.execPath,
      [wranglerJs, "dev", ...local, "--ip", "127.0.0.1", "--port", String(this.opts.port), "--show-interactive-dev-session=false"],
      { cwd: dir, env: { ...process.env, ...env } },
    );
    this.child = child;
    let exited = false;
    child.on("exit", () => {
      exited = true;
      if (this.child === child) {
        this.child = null;
        this.running = null;
      }
    });
    const ready = this.opts.ready ?? answers;
    const deadline = Date.now() + (this.opts.readyTimeoutMs ?? READY_TIMEOUT_MS);
    while (Date.now() < deadline && !exited) {
      if (await ready(this.url)) {
        this.running = { slug: s, hash };
        return { app: true, url: this.url, adminPassword };
      }
      await sleep(READY_POLL_MS);
    }
    this.stop();
    return { app: false, reason: "Mağaza parçaları bu bilgisayarda başlatılamadı." };
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.running = null;
    child?.kill();
  }
}

function writeLocalSetup(
  dir: string,
  paths: ReturnType<typeof loadValidClient>["paths"],
  config: ReturnType<typeof loadValidClient>["config"],
  s: string,
  secrets: Readonly<Record<string, string>>,
): { configFile: string; database: boolean } {
  const assetsDir = path.resolve(
    dir,
    preparePublishDir(dir, paths.distDir, { target: "preview", app: true, formAction: effectiveFormAction(paths.factoryDir), siteUrl: null }),
  );
  const plan = appPlanFor(
    PRODUCTS[readProductRecord(paths).product],
    readProductRecord(paths),
    config.business.country,
    sellerFacts(config as unknown as Record<string, unknown>),
  );
  const wrangler = appWranglerConfig({
    workerName: `arke-${s}-local`,
    compatibilityDate: WRANGLER_COMPAT_DATE,
    plan,
    resources: { database: { name: LOCAL_DB, id: LOCAL_DB_ID } },
    assetsDir,
    paymentVars: { ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on" },
  }) as ReturnType<typeof appWranglerConfig> & {
    d1_databases?: Array<Record<string, unknown>>;
    r2_buckets?: Array<{ binding: string; bucket_name: string }>;
  };
  const configFile = path.join(dir, "wrangler.json");
  writeFileSync(
    configFile,
    `${JSON.stringify(
      {
        ...wrangler,
        main: path.join(paths.root, APP_ENTRY),
        ...(wrangler.d1_databases ? { d1_databases: wrangler.d1_databases.map((d) => ({ ...d, migrations_dir: path.join(paths.root, MIGRATIONS_DIR) })) } : {}),
        ...(wrangler.r2_buckets ? { r2_buckets: wrangler.r2_buckets.map((b) => ({ binding: b.binding, bucket_name: b.bucket_name })) } : {}),
      },
      null,
      2,
    )}\n`,
  );
  const devVars = path.join(dir, ".dev.vars");
  writeFileSync(
    devVars,
    DEV_SECRETS.filter((k) => secrets[k])
      .map((k) => `${k}=${JSON.stringify(secrets[k])}`)
      .join("\n"),
  );
  try {
    chmodSync(devVars, 0o600);
  } catch {}
  return { configFile, database: plan.database };
}
