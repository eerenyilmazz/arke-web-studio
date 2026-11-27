import { prepareAppParts } from "../app-parts.js";
import { existsSync, readdirSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { FactoryConfig } from "../../config.js";
import type { ApprovalGate } from "../approval-gate.js";
import { snapshot, versionNotSaved } from "../../lib/client/versions.js";
import { monthlyBlock, resolvePolicy } from "../budget.js";
import { type BuildRecord, readDraftConfig } from "../../lib/client/client.js";
import { readJsonIfExists } from "../../lib/core/files.js";
import { clientPaths, safeJoin } from "../../lib/core/paths.js";
import * as tools from "../../tools.js";
import { HttpError } from "../http.js";
import { type JobRunner } from "../jobs.js";
import { TOOLS_NOTE, finalPrompt, translatePrompt } from "../prompts.js";
import { readSettings } from "../settings.js";
import { addonsNote } from "../addons.js";
import { readBusiness } from "../business.js";
import { ensureBaseKit } from "../../lib/site/custom-site.js";
import { FACTORY_ROOT } from "../../config.js";
import type { PreviewServer } from "../preview.js";
import { readProductRecord } from "../../deploy/app.js";
import { PRODUCTS } from "../../products/registry.js";

export const JSON_LIMIT = 256 * 1024;

export const UPLOAD_LIMIT = 15 * 1024 * 1024;

export const MAX_TEXT = 20_000;

export const BUSY = "Başka bir işlem sürüyor; tamamlanınca tekrar deneyiniz.";

export interface ApiDeps {
  readonly factory: FactoryConfig;
  readonly jobs: JobRunner;
  readonly preview: PreviewServer;
  readonly appPreview?: import("../app-preview.js").AppPreview;
  readonly gate: ApprovalGate;
  readonly verifyCloudflare?: (account: { token: string; accountId: string }) => Promise<{ ok: boolean; message: string }>;
  readonly factoryRoot?: string;
  readonly gitRunner?: import("../updater.js").Runner;
  readonly paymentRunner?: import("../../deploy/app.js").Runner;
  readonly paymentProviders?: readonly import("../../lib/client/payment-keys.js").PaymentProviderInfo[];
}

export type Handler = (deps: ApiDeps, req: IncomingMessage, res: ServerResponse, params: string[]) => Promise<void> | void;

export interface Route {
  readonly method: string;
  readonly pattern: RegExp;
  readonly handler: Handler;
}

export const SLUG = "([a-z0-9-]{3,40})";

export function asHttp<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, (error as Error).message);
  }
}

export async function rebuildAfterDirectEdit(deps: ApiDeps, slug: string, title: string, summary: string, note: string, apply: () => void) {
  await snapshot(clientPaths(deps.factory.clientsRoot, slug).root, `Önce: ${title}`).catch(versionNotSaved);
  try {
    apply();
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  return runOrConflict(() =>
    deps.jobs.startTask(
      slug,
      "build",
      title,
      async (log) => {
        log("Değişiklik doğrudan uygulandı (asistan kullanılmadı); site yeniden oluşturuluyor…");
        const r = await tools.buildSite(deps.factory, { slug });
        if (!r.passed)
          throw new Error(
            `Kontroller geçmedi: ${r.checks
              .filter((c) => c.status === "fail")
              .map((c) => c.name)
              .join(", ")}`,
          );
        return `${note} Kaynak kullanılmadı.`;
      },
      `${title}: ${summary}`,
    ),
  );
}

export function pageFiles(page: string): (rel: string) => boolean {
  if (page === "home") return (rel) => /^(?:[a-z]{2}\/)?index\.html$/.test(rel);
  return (rel) => new RegExp(`^(?:[a-z]{2}\\/)?${page}\\/index\\.html$`).test(rel);
}

const PARTS_NOTE =
  "This is an app site with the factory's ready-made parts (catalogue, enquiry inbox, admin screen): before placing a catalogue or a form, read rules/parts.md; never write app/, js/arke-parts.js or js/arke-basket.js.";

const isCustomDraft = (deps: ApiDeps, slug: string) =>
  (readDraftConfig(clientPaths(deps.factory.clientsRoot, slug)) as { template?: string }).template === "custom";

export function kindNote(factoryDir: string): string | null {
  const product = PRODUCTS[readProductRecord({ factoryDir }).product];
  const file = product?.rules.find((r) => r.startsWith("rules/products/"));
  if (!product || !file || !existsSync(path.join(FACTORY_ROOT, file))) return null;
  return `This is a ${product.name} (${product.id}) site: its pages and what each holds are in ${file}; read it before writing or changing pages.`;
}

export function launchAgent(deps: ApiDeps, slug: string, kind: string, title: string, prompt: string, request: string) {
  const blocked = monthlyBlock(deps.factory);
  if (blocked) throw new HttpError(409, blocked);
  const policy = resolvePolicy(deps.factory, slug, kind);
  if (isCustomDraft(deps, slug)) {
    ensureBaseKit(clientPaths(deps.factory.clientsRoot, slug), path.join(FACTORY_ROOT, "rules", "site-kit", "base.css"));
  }
  const parts = prepareAppParts(clientPaths(deps.factory.clientsRoot, slug), slug);
  const withSlug = `${prompt}\nThis job is about client slug "${slug}": pass slug "${slug}" to every tool call that takes one.`;
  const kindLine = isCustomDraft(deps, slug) ? kindNote(clientPaths(deps.factory.clientsRoot, slug).factoryDir) : null;
  const withKind = kindLine ? `${withSlug}\n${kindLine}` : withSlug;
  const withParts = parts.installed ? `${withKind}\n${PARTS_NOTE}` : withKind;
  const text = finalPrompt(withParts.startsWith(TOOLS_NOTE) ? withParts : `${TOOLS_NOTE}\n${withParts}`, {
    ...policy,
    panelLanguage: readSettings(deps.factory).panelLanguage,
    operator: readSettings(deps.factory).profile,
    addons: addonsNote(readBusiness(deps.factory, slug)?.addons),
  });
  return runOrConflict(() => deps.jobs.startAgent(slug, kind, title, text, request, policy));
}

export function lastBuildOf(deps: ApiDeps, slug: string): BuildRecord | null {
  return (readJsonIfExists(clientPaths(deps.factory.clientsRoot, slug).buildRecord) as BuildRecord | undefined) ?? null;
}

export function startTranslation(deps: ApiDeps, slug: string, since: string | null = null) {
  const build = lastBuildOf(deps, slug);
  if (!build?.passed || (since !== null && build.at < since)) return null;
  const paths = clientPaths(deps.factory.clientsRoot, slug);
  const draft = readDraftConfig(paths) as { template?: string; i18n?: { defaultLocale?: string; locales?: string[] } };
  const locales = draft.i18n?.locales ?? [];
  const def = draft.i18n?.defaultLocale ?? locales[0] ?? "en";
  if (draft.template !== "custom" || locales.length < 2 || deps.jobs.running()) return null;
  if (!existsSync(path.join(paths.root, "site", "index.html"))) return null;
  return launchAgent(
    deps,
    slug,
    "translate",
    "Diğer diller",
    translatePrompt(slug, def, locales),
    `Siteyi ${locales.filter((l) => l !== def).join(", ")} diline çevir.`,
  );
}

export function runOrConflict<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    throw new HttpError(409, (error as Error).message);
  }
}

export function safeFileName(name: string): string {
  const base = path
    .basename(name)
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^[-.]+/, "")
    .slice(0, 80);
  if (!base || base === "." || base === "..") throw new HttpError(400, "Geçersiz dosya adı.");
  return base;
}

export const IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
};

export function assetFiles(dir: string): Array<{ name: string; bytes: number }> {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && IMAGE_TYPES[path.extname(e.name).toLowerCase()])
    .map((e) => ({ name: e.name, bytes: statSync(path.join(dir, e.name)).size }));
}

export function inboxFiles(factory: FactoryConfig, slug: string): Array<{ name: string; bytes: number }> {
  const dir = safeJoin(factory.inboxDir, slug);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => ({ name: e.name, bytes: statSync(path.join(dir, e.name)).size }));
}

export function stringRecord(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(k)) out[k] = v.slice(0, MAX_TEXT);
  }
  return out;
}

export function isQa(x: unknown): x is { question: string; answer: string } {
  return (
    typeof x === "object" && x !== null && typeof (x as { question?: unknown }).question === "string" && typeof (x as { answer?: unknown }).answer === "string"
  );
}
