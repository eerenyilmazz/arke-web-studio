import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { readClientSecrets, saveCloudflare } from "../src/lib/core/accounts.js";
import type { RunOptions } from "../src/lib/core/exec.js";
import { clientPaths } from "../src/lib/core/paths.js";
import { setAdminPassword } from "../src/panel/app-parts.js";
import * as tools from "../src/tools.js";
import { COMPLETE_CONTENT, COMPLETE_PATCH, installStubTemplate } from "./helpers.js";
import { start, usePanelCleanup } from "./panel/harness.js";
import { localD1 } from "./products/d1.js";
import { BUYER } from "./products/shop-env.js";

usePanelCleanup();

const SLUG = "kupa-dukkani";
const CODE = "246810";
const PASSWORD = "dukkan-parolasi-2026";
const ORIGIN = "https://arke-kupa-dukkani-preview.example.workers.dev";

const SHOP_FACTS = {
  legal: { companyName: "Kupa Dükkanı Ltd. Şti.", companyNumber: "0123456789012345", registeredAddress: "Alsancak Mah. 1. Sok. No:3, İzmir", vatNumber: null },
  shop: {
    returnDays: 14,
    returnAddress: "Alsancak Mah. 1. Sok. No:3, İzmir",
    returnShipping: "seller",
    returnCarrier: null,
    deliveryDays: 3,
    shippingFee: 79,
    freeShippingOver: 1000,
    shipTo: "domestic",
    corporateInvoice: true,
  },
};

function fakeWrangler() {
  const calls: string[] = [];
  const runner = async (_cmd: string, args: readonly string[], _opts: RunOptions) => {
    const a = args.slice(1).join(" ");
    calls.push(a);
    const stdout = a.startsWith("d1 list")
      ? "[]"
      : a.startsWith("d1 create")
        ? 'database_id = "11111111-2222-3333-4444-555555555555"'
        : a === "deploy"
          ? `Deployed ${ORIGIN}`
          : "ok";
    return { code: 0, stdout, stderr: "" };
  };
  return { calls, runner };
}

async function clientWorker(root: string, env: Record<string, unknown>) {
  const entry = readFileSync(path.join(root, "app", "worker.js"), "utf8");
  const modules = [...entry.matchAll(/^import (\w+) from "\.\/parts\/([\w-]+\.js)";$/gm)].map((m) => m[2]!);
  const load = async (file: string) => (await import(pathToFileURL(path.join(root, "app", "parts", file)).href)).default;
  const { createApp } = await import(pathToFileURL(path.join(root, "app", "parts", "core.js")).href);
  const app = createApp({ adminHtml: readFileSync(path.join(root, "app", "admin.html"), "utf8"), parts: await Promise.all(modules.map(load)) });
  return {
    modules,
    call: (p: string, init: RequestInit = {}) => app.fetch(new Request(`${ORIGIN}${p}`, init), env, {}) as Promise<Response>,
  };
}

describe("end to end: an online shop from the panel to a paid test order", () => {
  it("opens the kind, asks for the shop's facts, takes and pays a test order on the preview, and keeps the live site shut", async () => {
    const keep = process.env.ARKE_ACCOUNTS_DIR;
    process.env.ARKE_ACCOUNTS_DIR = mkdtempSync(path.join(os.tmpdir(), "arke-e2e-shop-"));
    try {
      let worker: ReturnType<typeof localD1> | null = null;
      const paymentRunner = async (_cmd: string, args: readonly string[], _opts: RunOptions) => {
        const sql = args[args.indexOf("--command") + 1]!;
        return { code: 0, stdout: JSON.stringify([{ results: worker!.db.prepare(sql).all(), success: true }]), stderr: "" };
      };
      const { factory, base, auth } = await start(undefined, CODE, undefined, { paymentRunner });
      const json = { ...auth, "Content-Type": "application/json" };
      const api = async <T>(method: string, p: string, body?: unknown) => {
        const r = await fetch(`${base}${p}`, { method, headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        return { status: r.status, body: (await r.json()) as T };
      };
      installStubTemplate(factory.templatesDir);

      const kinds = (await api<{ products: Array<{ id: string; status: string }> }>("GET", "/api/products")).body.products;
      expect(kinds.find((k) => k.id === "ecommerce")?.status).toBe("active");
      expect(
        (await api("POST", "/api/clients", { slug: SLUG, businessName: "Kupa Dükkanı", industry: "ceramics shop", hostingModel: "managed", country: "TR" }))
          .status,
      ).toBeLessThan(300);
      expect((await api("PUT", `/api/clients/${SLUG}/business`, { product: "ecommerce" })).status).toBe(200);

      const app = async () =>
        (
          await api<{
            parts: string[];
            sale: { market: string; missing: Array<{ fact: string }> };
            payment: { providers: unknown[]; provider: string | null };
          }>("GET", `/api/clients/${SLUG}/app`)
        ).body;
      const before = await app();
      expect(before.parts).toEqual(expect.arrayContaining(["catalog", "cart", "payments", "legal-pages"]));
      expect(before.sale.market).toBe("tr");
      expect(before.sale.missing.map((m) => m.fact)).toEqual(
        expect.arrayContaining(["companyName", "registration", "returnAddress", "deliveryDays", "shipping", "shipTo"]),
      );
      expect(before.payment).toEqual(expect.objectContaining({ providers: [], provider: null }));

      const paths = clientPaths(factory.clientsRoot, SLUG);
      const locale = (JSON.parse(readFileSync(paths.config, "utf8")) as { i18n: { defaultLocale: string } }).i18n.defaultLocale;
      tools.updateClientConfig(factory, { slug: SLUG, patch: COMPLETE_PATCH });
      tools.saveContent(factory, { slug: SLUG, locale, content: COMPLETE_CONTENT });
      const asked = tools.questionnaireFor(factory, { slug: SLUG, round: 2 }).questionnaire;
      expect(asked.questionIds).toEqual(expect.arrayContaining(["shop-returns", "shop-delivery", "shop-shipping", "shop-ship-to", "shop-invoice", "legal"]));
      expect(asked.plainText).toContain("kaç gün içinde iade edebilir");

      tools.updateClientConfig(factory, { slug: SLUG, patch: SHOP_FACTS });
      expect((await app()).sale.missing).toEqual([]);
      expect(tools.questionnaireFor(factory, { slug: SLUG, round: 2 }).questionnaire.questionIds).not.toContain("shop-returns");

      setAdminPassword(SLUG, PASSWORD);
      expect((await tools.buildSite(factory, { slug: SLUG })).passed).toBe(true);
      expect((await api("POST", `/api/clients/${SLUG}/approve`, { kind: "site", code: CODE })).status).toBe(200);
      saveCloudflare({ accountId: "0123456789abcdef0123456789abcdef", token: "TokenTokenTokenTokenTokenTokenTok" });
      const w = fakeWrangler();
      await tools.deploy(factory, { slug: SLUG, target: "preview", runner: w.runner });
      const wrangler = JSON.parse(readFileSync(paths.wranglerConfig, "utf8")) as { name: string; vars: Record<string, string> };
      expect(wrangler.name).toBe(`arke-${SLUG}-preview`);
      expect(wrangler.vars).toMatchObject({ ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on", ARKE_PRIVACY_LAW: "KVKK" });
      const seller = JSON.parse(wrangler.vars.ARKE_SELLER!) as Record<string, unknown>;
      expect(seller).toMatchObject({
        companyName: "Kupa Dükkanı Ltd. Şti.",
        country: "TR",
        deliveryDays: 3,
        shippingFee: 7900,
        freeShippingOver: 100000,
        shipTo: "domestic",
      });

      worker = localD1(path.join(paths.root, "app", "migrations"));
      const secrets = readClientSecrets(SLUG);
      const shop = await clientWorker(paths.root, {
        ...wrangler.vars,
        DB: worker.DB,
        ASSETS: { fetch: async () => new Response("page") },
        ADMIN_PASSWORD_HASH: secrets.ADMIN_PASSWORD_HASH,
        SESSION_SECRET: secrets.SESSION_SECRET,
      });
      expect(shop.modules).toEqual(expect.arrayContaining(["catalog.js", "basket.js", "orders.js", "payments.js", "legal.js", "order-notices.js"]));
      const send = async <T>(p: string, init: RequestInit = {}) => {
        const r = await shop.call(p, init);
        return { status: r.status, headers: r.headers, body: (r.headers.get("Content-Type")?.includes("json") ? await r.json() : await r.text()) as T };
      };
      const login = await shop.call("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password: PASSWORD }),
        headers: { "Content-Type": "application/json" },
      });
      expect(login.status).toBe(200);
      const admin = { Cookie: login.headers.get("Set-Cookie")!.split(";")[0]!, Origin: ORIGIN, "Content-Type": "application/json" };
      const mug = await send<{ id: number }>("/api/admin/catalog/items", {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ name: "Sırlı kupa", price: 32000, stock: 3 }),
      });
      expect(mug.status).toBe(201);

      const legal = await send<{ version: string; documents: Array<{ id: string; accept: boolean }> }>("/api/legal");
      expect(legal.body.documents.filter((d) => d.accept).map((d) => d.id)).toEqual(["on-bilgilendirme", "mesafeli-satis"]);
      const lines = [{ item: mug.body.id, qty: 2, price: 32000 }];
      const checkout = (accept: unknown) =>
        send<{ ref: string; number: number; total: number; error?: string }>("/api/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.1.1.1" },
          body: JSON.stringify({ ...BUYER, lines, accept }),
        });
      expect((await checkout(undefined)).body.error).toMatch(/Satış koşullarını onaylamanız gerekiyor/);
      const order = await checkout(legal.body.version);
      expect(order.status).toBe(201);
      expect(order.body).toMatchObject({ subtotal: 64000, delivery: 7900, total: 71900 });

      const pay = await send<{ redirectUrl: string }>(`/api/orders/${order.body.ref}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "1.1.1.1" },
        body: JSON.stringify({ return: "/siparis/" }),
      });
      const page = new URL(pay.body.redirectUrl);
      expect(page.origin).toBe(ORIGIN);
      expect(page.pathname).toMatch(/^\/api\/payments\/test\/checkout\//);
      expect(await (await shop.call(page.pathname)).text()).toContain("Kartınızdan para çekilmez");
      const paid = await shop.call(page.pathname, {
        method: "POST",
        body: "outcome=paid",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN },
      });
      expect(paid.status).toBe(303);
      expect(paid.headers.get("Location")).toBe(`${ORIGIN}/siparis/?order=${order.body.ref}`);
      expect((await send<{ status: string }>(`/api/orders/${order.body.ref}`)).body.status).toBe("paid");

      const listed = await send<{ orders: Array<{ id: number; status: string }> }>("/api/admin/orders", { headers: admin });
      expect(listed.body.orders).toEqual([expect.objectContaining({ id: order.body.number, status: "paid" })]);
      const detail = await send<{ documents: Array<{ id: string }> }>(`/api/admin/orders/${order.body.number}`, { headers: admin });
      expect(detail.body.documents.map((d) => d.id)).toEqual(expect.arrayContaining(["on-bilgilendirme", "mesafeli-satis"]));
      const stock = worker.db.prepare("SELECT stock FROM catalog_items WHERE id = ?").get(mug.body.id) as { stock: number };
      expect(stock.stock).toBe(1);

      const test = await api<{ ready: boolean; ok: boolean; order: { ref: string }; checks: Array<{ id: string; status: string }> }>(
        "GET",
        `/api/clients/${SLUG}/payment-test`,
      );
      expect(test.body).toMatchObject({ ready: true, ok: true, order: { ref: order.body.ref } });
      expect(Object.fromEntries(test.body.checks.map((c) => [c.id, c.status]))).toMatchObject({
        provider: "pass",
        mode: "pass",
        status: "pass",
        amount: "pass",
        documents: "pass",
        mail: "warn",
      });
      expect((await api("POST", `/api/clients/${SLUG}/approve`, { kind: "payment", code: CODE, order: order.body.ref })).status).toBe(200);
      expect((await api("POST", `/api/clients/${SLUG}/approve`, { kind: "production", code: CODE })).status).toBe(200);
      const detailView = await api<{ approvals: Array<{ kind: string; valid: boolean }> }>("GET", `/api/clients/${SLUG}`);
      expect(detailView.body.approvals.map((a) => `${a.kind}:${a.valid}`)).toEqual(["content:true", "visual:true", "production:true", "payment:true"]);

      const live = fakeWrangler();
      const refused = tools.deploy(factory, { slug: SLUG, target: "production", runner: live.runner });
      await expect(refused).rejects.toThrow(/No payment provider is chosen/);
      await expect(tools.deploy(factory, { slug: SLUG, target: "production", runner: live.runner })).rejects.not.toThrow(/Missing payment test approval/);
      expect(live.calls).toEqual([]);
    } finally {
      process.env.ARKE_ACCOUNTS_DIR = keep;
    }
  });
});
