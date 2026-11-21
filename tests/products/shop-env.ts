import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { hashAdminPassword, installParts } from "../../src/parts/install.js";
import { PRODUCTS } from "../../src/products/registry.js";

const PASSWORD = "dogru-parola-2026";
const ORIGIN = "https://shop.example";

export async function shopApp() {
  const root = mkdtempSync(path.join(os.tmpdir(), "arke-shop-"));
  installParts({ root, factoryDir: path.join(root, ".factory") } as never, PRODUCTS.ecommerce);
  const load = async (file: string) => (await import(pathToFileURL(path.join(root, "app", "parts", file)).href)).default;
  const { createApp } = await import(pathToFileURL(path.join(root, "app", "parts", "core.js")).href);
  const db = new DatabaseSync(":memory:");
  const migrations = path.join(root, "app", "migrations");
  for (const f of readdirSync(migrations).sort()) db.exec(readFileSync(path.join(migrations, f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  const env = {
    DB: { prepare: (sql: string) => stmt(sql), batch: async (l: Array<ReturnType<typeof stmt>>) => Promise.all(l.map((s) => s.all())) },
    ASSETS: { fetch: async () => new Response("page") },
    ADMIN_PASSWORD_HASH: hashAdminPassword(PASSWORD),
    SESSION_SECRET: "s".repeat(40),
  };
  const app = createApp({ adminHtml: "<p></p>", parts: [await load("catalog.js"), await load("basket.js"), await load("inbox.js")] });
  const call = (p: string, init: RequestInit = {}) => app.fetch(new Request(`${ORIGIN}${p}`, init), env, {}) as Promise<Response>;
  const login = await call("/api/admin/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "Content-Type": "application/json" } });
  const cookie = login.headers.get("Set-Cookie")!.split(";")[0]!;
  const admin = async (method: string, p: string, body: unknown) =>
    (await call(p, { method, body: JSON.stringify(body), headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" } })).json();
  const basket = async (lines: unknown) => {
    const r = await call("/api/basket", { method: "POST", body: JSON.stringify({ lines }), headers: { "Content-Type": "application/json" } });
    return { status: r.status, cache: r.headers.get("Cache-Control"), body: (await r.json()) as Basket };
  };
  return { root, app, env, call, admin, basket };
}

export interface Line {
  key: string;
  item: number;
  variant: number | null;
  qty: number;
  status: string;
  unitPrice?: number;
  lineTotal?: number;
  previousPrice?: number;
  name: string;
  variantLabel: string;
}
export interface Basket {
  currency: string | null;
  lines: Line[];
  count: number;
  subtotal: number;
  changed: boolean;
  ready: boolean;
  error?: string;
}
