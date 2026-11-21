import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { hashAdminPassword, installParts } from "../../src/parts/install.js";
import { PRODUCTS } from "../../src/products/registry.js";

const PASSWORD = "dogru-parola-2026";
const ORIGIN = "https://shop.example";

export async function shopApp(opts: { adminHtml?: "installed" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "arke-shop-"));
  installParts({ root, factoryDir: path.join(root, ".factory") } as never, PRODUCTS.ecommerce);
  const load = async (file: string) => (await import(pathToFileURL(path.join(root, "app", "parts", file)).href)).default;
  const { createApp } = await import(pathToFileURL(path.join(root, "app", "parts", "core.js")).href);
  const db = new DatabaseSync(":memory:");
  const migrations = path.join(root, "app", "migrations");
  for (const f of readdirSync(migrations).sort()) db.exec(readFileSync(path.join(migrations, f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    sql,
    args,
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  const env = {
    DB: {
      prepare: (sql: string) => stmt(sql),
      batch: async (list: Array<ReturnType<typeof stmt>>) => {
        db.exec("BEGIN");
        try {
          const out = list.map((s) => {
            const results = db.prepare(s.sql).all(...(s.args as never[]));
            const changes = /^\s*(INSERT|UPDATE|DELETE)/i.test(s.sql) ? Number((db.prepare("SELECT changes() AS n").get() as { n: number }).n) : 0;
            return { results, meta: { changes } };
          });
          db.exec("COMMIT");
          return out;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
    ASSETS: { fetch: async () => new Response("page") },
    ADMIN_PASSWORD_HASH: hashAdminPassword(PASSWORD),
    SESSION_SECRET: "s".repeat(40),
    ARKE_LOCALE: "tr-TR",
    ARKE_SELLER: JSON.stringify(SELLER),
  } as Record<string, unknown> & { DB: unknown; ASSETS: unknown };
  const parts = [await load("catalog.js"), await load("basket.js"), await load("orders.js"), await load("legal.js"), await load("payments.js"), await load("order-notices.js"), await load("inbox.js")];
  const adminHtml = opts.adminHtml ? readFileSync(path.join(root, "app", "admin.html"), "utf8") : "<p></p>";
  const app = createApp({ adminHtml, parts });
  const flow = await import(pathToFileURL(path.join(root, "app", "parts", "order-flow.js")).href);
  const call = (p: string, init: RequestInit = {}) => app.fetch(new Request(`${ORIGIN}${p}`, init), env, {}) as Promise<Response>;
  const login = await call("/api/admin/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "Content-Type": "application/json" } });
  const cookie = login.headers.get("Set-Cookie")!.split(";")[0]!;
  const admin = async (method: string, p: string, body: unknown) =>
    (await call(p, { method, body: JSON.stringify(body), headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" } })).json();
  const basket = async (lines: unknown) => {
    const r = await call("/api/basket", { method: "POST", body: JSON.stringify({ lines }), headers: { "Content-Type": "application/json" } });
    return { status: r.status, cache: r.headers.get("Cache-Control"), body: (await r.json()) as Basket };
  };
  const legalVersion = async () => ((await (await call("/api/legal")).json()) as { version: string | null }).version;
  const checkout = async (lines: unknown, buyer: Record<string, unknown> = BUYER, ip = "1.1.1.1") => {
    const accept = "accept" in buyer ? buyer.accept : await legalVersion();
    const r = await call("/api/checkout", {
      method: "POST",
      body: JSON.stringify({ ...buyer, accept, lines }),
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    });
    return { status: r.status, body: (await r.json()) as Placed & { error?: string; basket?: Basket } };
  };
  const testPayments = (keys: Record<string, string> = {}) => {
    Object.assign(env, { ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on", PAYMENT_KEYS: JSON.stringify({ webhookSecret: WEBHOOK_SECRET, ...keys }) });
  };
  const outbox: Mail[] = [];
  const testMail = (keys: Record<string, string> = {}) => {
    Object.assign(env, {
      ARKE_MAIL_PROVIDER: "test",
      ARKE_MAIL_TEST: "on",
      ARKE_TEST_OUTBOX: outbox,
      MAIL_KEYS: JSON.stringify({ from: "Kupa Dükkanı <siparis@shop.example>", notify: "isletme@shop.example", ...keys }),
    });
  };
  const pay = async (ref: string, body: unknown = {}, ip = "1.1.1.1") => {
    const r = await call(`/api/orders/${ref}/pay`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    });
    return { status: r.status, body: (await r.json()) as { redirectUrl?: string; error?: string } };
  };
  const sessionOf = (ref: string, attempt = 1) =>
    (db.prepare("SELECT p.session_id FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.ref = ? AND p.attempt = ?").get(ref, attempt) as { session_id: string })
      .session_id;
  const { hmac } = await import(pathToFileURL(path.join(root, "app", "parts", "core.js")).href);
  const event = async (body: Record<string, unknown>, secret = WEBHOOK_SECRET) => {
    const raw = JSON.stringify(body);
    const r = await call("/api/payments/test/webhook", {
      method: "POST",
      body: raw,
      headers: { "Content-Type": "application/json", "X-Arke-Test-Signature": await hmac(secret, raw) },
    });
    return { status: r.status, body: (await r.json()) as { ok?: boolean; outcome?: string; duplicate?: boolean; error?: string } };
  };
  return { root, app, env, db, flow, call, legalVersion, admin, basket, checkout, testPayments, testMail, outbox, pay, sessionOf, event };
}

export interface Mail {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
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

export const SELLER = {
  name: "Kupa Dükkanı",
  companyName: "Kupa Dükkanı Tasarım Ltd. Şti.",
  companyNumber: "0123456789000015",
  vatNumber: "1234567890",
  address: "Örnek Mah. Deneme Cad. No: 1, 35000 Konak/İzmir",
  email: "destek@shop.example",
  phone: "+90 232 000 00 00",
  country: "TR",
  returnDays: 14,
  returnAddress: "Örnek Mah. Deneme Cad. No: 1, 35000 Konak/İzmir",
  returnCarrier: "Örnek Kargo",
  returnShipping: "seller",
  deliveryDays: 3,
};

export const WEBHOOK_SECRET = "test-webhook-secret-0123456789";

export const BUYER = {
  name: "Deniz Kaya",
  email: "Deniz@Example.com",
  phone: "+90 532 000 00 00",
  line1: "Örnek Sok. 1/2",
  city: "İzmir",
  postcode: "35000",
  note: "Kapıya bırakın.",
};

export interface Placed {
  ref: string;
  number: number;
  status: string;
  currency: string;
  total: number;
  holdUntil: string;
}
