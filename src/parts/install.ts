import { createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../config.js";
import { APP_ENTRY, MIGRATIONS_DIR, readProductRecord, writeProductRecord } from "../deploy/app.js";
import type { ClientPaths } from "../lib/core/paths.js";
import type { FactoryPart, ProductId, ProductModule } from "../products/registry.js";

export const PARTS_DIR = path.join(FACTORY_ROOT, "parts");
export type PartsFolder = "shared" | ProductId;
export const partsDir = (folder: PartsFolder): string => path.join(PARTS_DIR, folder);
export const SHARED_PARTS_DIR = partsDir("shared");
export const SITE_PARTS_JS = "js/arke-parts.js";
export const ADMIN_PASSWORD_SECRET = "ADMIN_PASSWORD_HASH";
export const SESSION_SECRET = "SESSION_SECRET";
export const NOTIFY_WEBHOOK_SECRET = "NOTIFY_WEBHOOK_URL";
const PBKDF2_ITERATIONS = 100_000;
export const MIN_ADMIN_PASSWORD = 10;

interface PartSpec {
  readonly folder: PartsFolder;
  readonly module?: { readonly file: string; readonly name: string };
  readonly migrations: readonly string[];
  readonly site: boolean;
  readonly secrets: readonly string[];
  readonly optionalSecrets: readonly string[];
}

const CORE: PartSpec = {
  folder: "shared",
  migrations: ["0001_core.sql", "0004_privacy.sql"],
  site: false,
  secrets: [ADMIN_PASSWORD_SECRET, SESSION_SECRET],
  optionalSecrets: [],
};

export const READY_PARTS: Partial<Record<FactoryPart, PartSpec>> = {
  admin: CORE,
  catalog: {
    folder: "shared",
    module: { file: "catalog.js", name: "catalog" },
    migrations: ["0002_catalog.sql", "0005_catalog_variants.sql"],
    site: true,
    secrets: [],
    optionalSecrets: [],
  },
  notifications: {
    folder: "shared",
    module: { file: "inbox.js", name: "notifications" },
    migrations: ["0003_inbox.sql"],
    site: true,
    secrets: [],
    optionalSecrets: [NOTIFY_WEBHOOK_SECRET],
  },
};

export interface InstallResult {
  readonly installed: boolean;
  readonly parts: readonly FactoryPart[];
  readonly written: readonly string[];
  readonly migrationConflicts: readonly string[];
}

function writeIfChanged(file: string, content: string, written: string[], rel: string): void {
  if (existsSync(file) && readFileSync(file, "utf8") === content) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  written.push(rel);
}

export function workerSource(specs: readonly PartSpec[]): string {
  const mods = specs.flatMap((s) => (s.module ? [s.module] : []));
  return [
    'import adminHtml from "./admin.html";',
    'import { createApp } from "./parts/core.js";',
    ...mods.map((m) => `import ${m.name} from "./parts/${m.file}";`),
    "",
    `export default createApp({ adminHtml, parts: [${mods.map((m) => m.name).join(", ")}] });`,
    "",
  ].join("\n");
}

export function installParts(paths: ClientPaths, module: ProductModule): InstallResult {
  if (module.deploy !== "app") return { installed: false, parts: [], written: [], migrationConflicts: [] };
  const parts = module.parts.filter((p) => READY_PARTS[p]);
  const specs = [CORE, ...parts.map((p) => READY_PARTS[p]!).filter((s) => s !== CORE)];
  const written: string[] = [];
  const conflicts: string[] = [];
  const src = (folder: PartsFolder, ...p: string[]) => readFileSync(path.join(partsDir(folder), ...p), "utf8");

  writeIfChanged(path.join(paths.root, "app", "parts", "core.js"), src("shared", "app", "core.js"), written, "app/parts/core.js");
  writeIfChanged(path.join(paths.root, "app", "admin.html"), src("shared", "app", "admin.html"), written, "app/admin.html");
  for (const s of specs) {
    if (s.module)
      writeIfChanged(path.join(paths.root, "app", "parts", s.module.file), src(s.folder, "app", s.module.file), written, `app/parts/${s.module.file}`);
    for (const m of s.migrations) {
      const dest = path.join(paths.root, MIGRATIONS_DIR, m);
      const want = src(s.folder, "migrations", m);
      if (!existsSync(dest)) writeIfChanged(dest, want, written, `${MIGRATIONS_DIR}/${m}`);
      else if (readFileSync(dest, "utf8") !== want) conflicts.push(m);
    }
  }
  writeIfChanged(path.join(paths.root, APP_ENTRY), workerSource(specs), written, APP_ENTRY);
  if (specs.some((s) => s.site))
    writeIfChanged(path.join(paths.root, "site", SITE_PARTS_JS), src("shared", "site", "arke-parts.js"), written, `site/${SITE_PARTS_JS}`);

  const record = readProductRecord(paths);
  const secrets = [...new Set(specs.flatMap((s) => s.secrets))].sort();
  const optionalSecrets = [...new Set(specs.flatMap((s) => s.optionalSecrets))].sort();
  if (JSON.stringify(record.secrets ?? []) !== JSON.stringify(secrets) || JSON.stringify(record.optionalSecrets ?? []) !== JSON.stringify(optionalSecrets))
    writeProductRecord(paths, { ...record, product: module.id, secrets, optionalSecrets });
  return { installed: true, parts: ["admin", ...parts.filter((p) => p !== "admin")], written, migrationConflicts: conflicts };
}

export function isFactorySiteScript(rel: string, text: string): boolean {
  if (rel !== SITE_PARTS_JS) return false;
  const file = path.join(SHARED_PARTS_DIR, "site", "arke-parts.js");
  return existsSync(file) && sha(readFileSync(file, "utf8")) === sha(text);
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function hashAdminPassword(password: string): string {
  if (password.length < MIN_ADMIN_PASSWORD) throw new Error(`Parola en az ${MIN_ADMIN_PASSWORD} karakter olmalı.`);
  if (password.length > 200) throw new Error("Parola en fazla 200 karakter olabilir.");
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, "sha256");
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export const newSessionSecret = (): string => randomBytes(48).toString("base64url");
