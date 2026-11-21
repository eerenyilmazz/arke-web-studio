import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Browser, findBrowser, launchBrowser } from "../e2e/harness.js";
import { shopApp } from "./shop-env.js";

const executable = findBrowser();
let browser: Browser | null = null;

const page = (body: string) =>
  `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mağaza</title></head><body>
<a href="/sepet/">Sepet <span data-arke-basket-count hidden></span></a>
<p data-arke-basket-status></p>
${body}
<script src="/js/arke-parts.js"></script><script src="/js/arke-basket.js"></script></body></html>`;

const SHOP = page(`<section data-arke-catalog>
  <template data-arke-item><article><h3 data-field="name"></h3><span data-field="price"></span>
    <label>Beden <select data-field="variants"></select></label><span data-field="availability"></span>
    <button type="button" data-arke-add>Sepete ekle</button></article></template>
  <p data-arke-empty hidden>Ürün yok.</p>
</section>`);

const BASKET = page(`<section data-arke-basket>
  <template data-arke-line><article><span data-field="name"></span> <span data-field="variant"></span> <span data-field="price"></span>
    <button type="button" data-arke-step="-1">−</button><input data-field="qty" type="number" aria-label="Adet"><button type="button" data-arke-step="1">+</button>
    <span data-field="total"></span><p data-field="notice"></p><button type="button" data-arke-remove>Kaldır</button></article></template>
  <p data-arke-empty hidden>Sepetiniz boş.</p>
  <p data-arke-error hidden>Sepet yüklenemedi.</p>
  <div data-arke-summary hidden><span data-field="count"></span> ürün, <span data-field="subtotal"></span> <a href="/odeme/" data-arke-checkout>Ödemeye geç</a></div>
</section>`);

const CHECKOUT = page(`<section data-arke-basket>
  <template data-arke-line><article><span data-field="name"></span> <span data-field="qty"></span> <span data-field="total"></span><p data-field="notice"></p></article></template>
  <p data-arke-empty hidden>Sepetiniz boş.</p>
  <div data-arke-summary hidden>Ara toplam <span data-field="subtotal"></span></div>
</section>
<form data-arke-checkout-form data-arke-next="/siparis/">
  <label>Ad soyad <input name="name" autocomplete="name" required></label>
  <label>E-posta <input name="email" type="email" autocomplete="email" required></label>
  <label>Telefon <input name="phone" type="tel" autocomplete="tel" required></label>
  <label>Adres <input name="line1" autocomplete="address-line1" required></label>
  <label>Şehir <input name="city" autocomplete="address-level2" required></label>
  <label>Not <textarea name="note"></textarea></label>
  <input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px">
  <label><input type="checkbox" name="accept" data-arke-legal-accept>
    <a href="/iade/" data-arke-legal-link="on-bilgilendirme">Ön Bilgilendirme Formu</a>'nu ve
    <a href="/iade/" data-arke-legal-link="mesafeli-satis">Mesafeli Satış Sözleşmesi</a>'ni okudum, onaylıyorum.</label>
  <p data-arke-form-status role="status"></p>
  <button type="submit">Siparişi oluştur</button>
</form>
<dialog data-arke-legal-view><div data-arke-legal-body></div><button type="button" data-arke-legal-close>Kapat</button></dialog>`);

const RETURNS = page(`<main data-arke-legal="cayma-iade"><p>Yükleniyor…</p></main>`);

const ORDER = page(`<section data-arke-order>
  <div data-arke-order-state="pending" hidden><p>Ödemeniz bekleniyor.</p><button type="button" data-arke-pay>Ödemeyi tamamla</button></div>
  <div data-arke-order-state="paid" hidden><h1>Siparişiniz alındı</h1><p>No <span data-field="number"></span> · <span data-field="total"></span></p></div>
  <div data-arke-order-state="cancelled" hidden><p>İptal edildi.</p></div>
  <div data-arke-order-state="refunded" hidden><p>İade edildi.</p></div>
  <div data-arke-order-state="missing" hidden><p>Sipariş bulunamadı.</p></div>
  <div data-arke-order-state="error" hidden><p>Yüklenemedi.</p></div>
  <template data-arke-order-line><div class="line"><span data-field="name"></span> × <span data-field="qty"></span></div></template>
</section>`);

async function serve() {
  const shop = await shopApp({ adminHtml: "installed" });
  const files: Record<string, [string, string]> = {
    "/": [SHOP, "text/html"],
    "/sepet/": [BASKET, "text/html"],
    "/odeme/": [CHECKOUT, "text/html"],
    "/siparis/": [ORDER, "text/html"],
    "/iade/": [RETURNS, "text/html"],
    "/js/arke-parts.js": [readFileSync(path.join(shop.root, "site", "js", "arke-parts.js"), "utf8"), "text/javascript"],
    "/js/arke-basket.js": [readFileSync(path.join(shop.root, "site", "js", "arke-basket.js"), "utf8"), "text/javascript"],
  };
  shop.env.ASSETS = {
    fetch: async (req: Request) => {
      const f = files[new URL(req.url).pathname];
      return f ? new Response(f[0], { headers: { "Content-Type": f[1] } }) : new Response("yok", { status: 404 });
    },
  };
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers))
      if (typeof v === "string") headers.set(k, k === "cookie" ? v.replace(/(^|; )arke_admin=/, "$1__Host-arke_admin=") : v);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks);
    const r = (await shop.app.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body }), shop.env, {})) as Response;
    const out: Record<string, string> = {};
    r.headers.forEach((v, k) => {
      out[k] = k === "set-cookie" ? v.replace("__Host-", "").replace("; Secure", "") : v;
    });
    res.writeHead(r.status, out).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { ...shop, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

beforeAll(async () => {
  browser = await launchBrowser(executable);
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const ui = () => (executable ? it : it.skip);

describe("basket part on the pages", { timeout: 60_000 }, () => {
  ui()("adds from the catalogue, keeps the basket in the browser, and shows changes the server finds", async (ctx) => {
    if (!browser) return ctx.skip();
    const { base, server, admin } = await serve();
    const mug = (await admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000 })) as { id: number };
    const tee = (await admin("POST", "/api/admin/catalog/items", {
      name: "Tişört",
      price: 40000,
      variants: [
        { label: "S", stock: 0 },
        { label: "M", stock: 1, price: 45000 },
      ],
    })) as { id: number };
    const tab = await browser.newPage();
    const errors: string[] = [];
    tab.on("pageerror", (e) => errors.push(e.message));
    await tab.goto(`${base}/`);
    const card = (name: string) => tab.locator("article", { has: tab.locator(`h3:text-is("${name}")`) });
    await card("Tişört").waitFor();
    expect(await card("Kupa").locator("select").count()).toBe(0);
    expect(await card("Tişört").locator("option").evaluateAll((os) => os.map((o) => [o.textContent, (o as HTMLOptionElement).disabled]))).toEqual([
      ["S (Tükendi)", true],
      ["M", false],
    ]);
    expect(await card("Tişört").locator('[data-field="price"]').textContent()).toContain("450");
    expect(await card("Tişört").getAttribute("data-item-id")).toBe(String(tee.id));

    await card("Kupa").locator("[data-arke-add]").click();
    await expect.poll(() => tab.textContent("[data-arke-basket-status]")).toBe("Sepete eklendi.");
    await card("Kupa").locator("[data-arke-add]").click();
    await card("Tişört").locator("[data-arke-add]").click();
    await expect.poll(() => tab.textContent("[data-arke-basket-count]")).toBe("3");
    await tab.textContent("[data-arke-basket-status]");
    await card("Tişört").locator("[data-arke-add]").click();
    await expect.poll(() => tab.textContent("[data-arke-basket-status]")).toBe("Stokta 1 adet var; adet güncellendi.");
    expect(await tab.textContent("[data-arke-basket-count]")).toBe("3");
    expect(await tab.evaluate(() => document.cookie)).toBe("");

    await admin("PUT", `/api/admin/catalog/items/${mug.id}`, { name: "Kupa", price: 30000 });
    await tab.goto(`${base}/sepet/`);
    const line = (name: string) => tab.locator("article", { has: tab.locator(`[data-field="name"]:text-is("${name}")`) });
    await line("Kupa").waitFor();
    expect(await line("Kupa").locator('[data-field="notice"]').textContent()).toMatch(/^Fiyat değişti: önceki .*250,00, şimdi .*300,00\.$/);
    expect(await line("Tişört").locator('[data-field="variant"]').textContent()).toBe("M");
    expect(await tab.textContent('[data-arke-summary] [data-field="subtotal"]')).toContain("1.050,00");
    expect(await tab.getAttribute("[data-arke-checkout]", "aria-disabled")).toBeNull();

    await line("Kupa").locator('[data-arke-step="1"]').click();
    await expect.poll(() => line("Kupa").locator('[data-field="qty"]').inputValue()).toBe("3");
    expect(await line("Kupa").locator('[data-field="notice"]').isHidden()).toBe(true);
    expect(await tab.textContent('[data-arke-summary] [data-field="subtotal"]')).toContain("1.350,00");

    await admin("PUT", `/api/admin/catalog/items/${tee.id}`, {
      name: "Tişört",
      price: 40000,
      variants: [
        { id: 1, label: "S", stock: 0 },
        { id: 2, label: "M", stock: 0, price: 45000 },
      ],
    });
    await tab.reload();
    await line("Tişört").waitFor();
    expect(await line("Tişört").locator('[data-field="notice"]').textContent()).toBe("Tükendi; siparişe eklenmez.");
    expect(await line("Tişört").getAttribute("data-status")).toBe("sold-out");
    expect(await tab.textContent('[data-arke-summary] [data-field="subtotal"]')).toContain("900,00");

    await line("Kupa").locator("[data-arke-remove]").click();
    await expect.poll(() => tab.getAttribute("[data-arke-checkout]", "aria-disabled")).toBe("true");
    await line("Tişört").locator("[data-arke-remove]").click();
    await expect.poll(() => tab.isVisible("[data-arke-empty]")).toBe(true);
    expect(await tab.isHidden("[data-arke-summary]")).toBe(true);
    expect(await tab.isHidden("[data-arke-basket-count]")).toBe(true);
    expect(errors).toEqual([]);
    await tab.close();
    server.close();
  });

  ui()("places an order from the checkout form, and the business sees and cancels it in the admin screen", async (ctx) => {
    if (!browser) return ctx.skip();
    const { base, server, admin, db } = await serve();
    const mug = (await admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000, stock: 3 })) as { id: number };
    const tab = await browser.newPage();
    const errors: string[] = [];
    tab.on("pageerror", (e) => errors.push(e.message));
    tab.on("dialog", (d) => d.accept());
    const fillBasket = (price: number) =>
      tab.evaluate(
        ([item, seen]) => localStorage.setItem("arke-basket", JSON.stringify({ v: 1, lines: [{ item, variant: null, qty: 2, price: seen }] })),
        [mug.id, price],
      );
    await tab.goto(`${base}/odeme/`);
    await fillBasket(1);
    await tab.reload();
    await tab.fill('[name="name"]', "Deniz Kaya");
    await tab.fill('[name="email"]', "deniz@example.com");
    await tab.fill('[name="phone"]', "+90 532 000 00 00");
    await tab.fill('[name="line1"]', "Örnek Sok. 1");
    await tab.fill('[name="city"]', "İzmir");
    await tab.click('button[type="submit"]');
    await expect.poll(() => tab.textContent("[data-arke-form-status]")).toBe("Devam etmek için satış koşullarını onaylayın.");
    await tab.click('[data-arke-legal-link="mesafeli-satis"]');
    await tab.waitForSelector("dialog[data-arke-legal-view][open]");
    expect(await tab.textContent("[data-arke-legal-body] h1")).toBe("Mesafeli Satış Sözleşmesi");
    expect(await tab.textContent("[data-arke-legal-body]")).toContain("Ad soyad: Deniz Kaya");
    expect(await tab.textContent("[data-arke-legal-body]")).toContain("Kupa × 2: ₺500,00");
    await tab.click("[data-arke-legal-close]");
    expect(await tab.isVisible("dialog[data-arke-legal-view]")).toBe(false);
    await tab.check("[data-arke-legal-accept]");
    await fillBasket(1);
    await tab.click('button[type="submit"]');
    await expect.poll(() => tab.textContent("[data-arke-form-status]")).toBe("Sepetiniz değişti; lütfen kontrol edip tekrar deneyin.");
    await expect.poll(() => tab.evaluate(() => JSON.parse(localStorage.getItem("arke-basket") || "{}").lines?.[0]?.price)).toBe(25000);
    expect((db.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number }).n).toBe(0);

    await Promise.all([tab.waitForURL(/\/siparis\/\?order=[A-Za-z0-9_-]{24}$/), tab.click('button[type="submit"]')]);
    expect(await tab.evaluate(() => JSON.parse(localStorage.getItem("arke-basket") || "{}").lines)).toEqual([]);
    expect(await tab.isHidden("[data-arke-basket-count]")).toBe(true);
    const order = db.prepare("SELECT id, status, total_minor, email FROM orders").get();
    expect(order).toEqual({ id: 1, status: "pending", total_minor: 50000, email: "deniz@example.com" });
    expect(db.prepare("SELECT doc FROM order_documents ORDER BY id").all()).toEqual([{ doc: "on-bilgilendirme" }, { doc: "mesafeli-satis" }]);

    await tab.goto(`${base}/admin`);
    await tab.fill("#password", "dogru-parola-2026");
    await tab.click("#login-form button[type=submit]");
    await tab.waitForSelector('#tabs button[data-part="orders"][aria-current="page"]');
    await tab.waitForSelector("#orders tr td");
    expect(await tab.locator("#orders tr td").allTextContents()).toEqual(
      expect.arrayContaining(["#1", "Deniz Kayadeniz@example.com", "2", "Ödeme bekleniyor"]),
    );
    await tab.click("#orders button");
    await tab.waitForSelector("#order:not([hidden]) h2");
    expect(await tab.textContent("#order h2")).toBe("Sipariş #1");
    expect(await tab.textContent("#order")).toContain("Örnek Sok. 1");
    await tab.click("#order button.danger");
    await expect.poll(() => tab.textContent("#order .badge")).toBe("İptal edildi");
    expect(await tab.textContent("#msg")).toBe("Sipariş durumu güncellendi.");
    expect(await tab.textContent("#order-history ul")).toContain("İptal edildi (yönetim)");
    expect((db.prepare("SELECT stock FROM catalog_items WHERE id = ?").get(mug.id) as { stock: number }).stock).toBe(3);
    await tab.setViewportSize({ width: 375, height: 800 });
    expect(await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    expect(errors).toEqual([]);
    await tab.close();
    server.close();
  });

  ui()("pays through the provider, shows paid only after the provider's message, ships with a tracking link and refunds from the admin screen", async (ctx) => {
    if (!browser) return ctx.skip();
    const { base, server, admin, db, testPayments, testMail, outbox, event, sessionOf } = await serve();
    testPayments();
    testMail();
    const mug = (await admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000, stock: 3 })) as { id: number };
    const tab = await browser.newPage();
    const errors: string[] = [];
    tab.on("pageerror", (e) => errors.push(e.message));
    tab.on("dialog", (d) => d.accept());
    await tab.goto(`${base}/siparis/?order=bilinmeyen`);
    await tab.waitForSelector('[data-arke-order-state="missing"]:not([hidden])');
    await tab.goto(`${base}/odeme/`);
    await tab.evaluate((item) => localStorage.setItem("arke-basket", JSON.stringify({ v: 1, lines: [{ item, variant: null, qty: 1, price: 25000 }] })), mug.id);
    await tab.reload();
    await tab.fill('[name="name"]', "Deniz Kaya");
    await tab.fill('[name="email"]', "deniz@example.com");
    await tab.fill('[name="phone"]', "+90 532 000 00 00");
    await tab.fill('[name="line1"]', "Örnek Sok. 1");
    await tab.fill('[name="city"]', "İzmir");
    await tab.check("[data-arke-legal-accept]");
    await Promise.all([tab.waitForURL(/\/siparis\/\?order=[A-Za-z0-9_-]{24}$/), tab.click('button[type="submit"]')]);
    const ref = new URL(tab.url()).searchParams.get("order")!;
    await tab.waitForSelector('[data-arke-order-state="pending"]:not([hidden])');
    expect(await tab.isHidden('[data-arke-order-state="paid"]')).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM payments").get()).toEqual({ n: 1 });

    await Promise.all([tab.waitForURL(/\/siparis\/\?order=/), tab.click("[data-arke-pay]")]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM payments").get()).toEqual({ n: 1 });

    expect((await event({ id: "evt_ui", type: "paid", session: sessionOf(ref), amount: 25000, currency: "TRY" })).body.outcome).toBe("paid");
    await tab.waitForSelector('[data-arke-order-state="paid"]:not([hidden])', { timeout: 10_000 });
    expect(await tab.textContent('[data-arke-order-state="paid"] [data-field="number"]')).toBe("1");
    expect(await tab.textContent('[data-arke-order-state="paid"] [data-field="total"]')).toContain("250,00");
    expect(await tab.textContent(".line")).toBe("Kupa × 1");
    expect(await tab.getAttribute("[data-arke-order]", "data-status")).toBe("paid");

    await tab.goto(`${base}/admin`);
    await tab.fill("#password", "dogru-parola-2026");
    await tab.click("#login-form button[type=submit]");
    await tab.waitForSelector("#orders tr td");
    await tab.click("#orders button");
    await tab.waitForSelector("#order-payments");
    expect(await tab.textContent("#order-payments li")).toContain("Alındı (test)");
    expect(await tab.locator("#order-notices li").allTextContents()).toEqual([
      expect.stringContaining("Sipariş onayı (müşteriye) · Gönderildi"),
      expect.stringContaining("Yeni sipariş (işletmeye) · Gönderildi"),
    ]);
    await tab.fill("#order-tracking", "https://kargo.example/takip/42");
    await tab.click("#order button.primary");
    await expect.poll(() => tab.textContent("#order .badge")).toBe("Kargoda");
    expect(await tab.getAttribute('#order a[href^="https://kargo.example"]', "href")).toBe("https://kargo.example/takip/42");
    expect(outbox.map((m) => m.subject)).toEqual(["Siparişiniz alındı (#1)", "Yeni sipariş #1 · ₺250,00", "Siparişiniz kargoya verildi (#1)"]);
    expect(outbox.at(-1)!.text).toContain("https://kargo.example/takip/42");
    await tab.click("#order [data-refund]");
    await expect.poll(() => tab.textContent("#order .badge")).toBe("İade edildi");
    expect(await tab.textContent("#msg")).toBe("Ödeme iade edildi.");
    expect(db.prepare("SELECT status FROM payments").get()).toEqual({ status: "refunded" });
    expect(outbox.at(-1)!.subject).toBe("Siparişinizin ücreti iade edildi (#1)");

    await tab.goto(`${base}/siparis/?order=${ref}`);
    await tab.waitForSelector('[data-arke-order-state="refunded"]:not([hidden])');
    await tab.goto(`${base}/iade/`);
    await tab.waitForSelector('[data-arke-legal][data-state="ready"]');
    expect(await tab.textContent("[data-arke-legal] h1")).toBe("Cayma Hakkı ve İade");
    expect(await tab.textContent("[data-arke-legal]")).toContain("14 gün içinde sözleşmeden cayabilir");
    expect(errors).toEqual([]);
    await tab.close();
    server.close();
  });
});
