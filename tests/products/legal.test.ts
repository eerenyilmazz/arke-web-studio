import { describe, expect, it } from "vitest";
import { appPlanFor, appWranglerConfig } from "../../src/deploy/app.js";
import { saleTerms, sellerFacts } from "../../src/lib/client/seller.js";
import { PRODUCTS } from "../../src/products/registry.js";
import { BUYER, SELLER, shopApp } from "./shop-env.js";

async function shop(seller: Record<string, unknown> | null = SELLER) {
  const s = await shopApp();
  if (seller) s.env.ARKE_SELLER = JSON.stringify(seller);
  else delete s.env.ARKE_SELLER;
  const mug = (await s.admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000, stock: 5 })) as { id: number };
  const get = async (p: string) => {
    const r = await s.call(p);
    return { status: r.status, headers: r.headers, body: r.headers.get("Content-Type")?.includes("json") ? await r.json() : await r.text() };
  };
  const stock = () => (s.db.prepare("SELECT stock FROM catalog_items WHERE id = ?").get(mug.id) as { stock: number }).stock;
  return { ...s, mug: mug.id, get, stock, lines: [{ item: mug.id, qty: 2, price: 25000 }] };
}

describe("legal pages: what the shop shows", () => {
  it("lists the documents of the market and fills the general ones with the seller's facts", async () => {
    const s = await shop({ ...SELLER, companyName: "Kupa <b>Ltd</b>" });
    const overview = (await s.get("/api/legal")).body;
    expect(overview).toMatchObject({ market: "tr", supported: true, ready: true, missing: [] });
    expect(overview.version).toMatch(/^tr-2026-11-[0-9a-f]{8}$/);
    expect(overview.documents.map((d: { id: string; accept: boolean }) => [d.id, d.accept])).toEqual([
      ["on-bilgilendirme", true],
      ["mesafeli-satis", true],
      ["cayma-iade", false],
    ]);
    const returns = (await s.get("/api/legal/cayma-iade")).body;
    expect(returns.title).toBe("Cayma Hakkı ve İade");
    expect(returns.html).toContain("Unvan: Kupa &lt;b&gt;Ltd&lt;/b&gt;");
    expect(returns.html).not.toContain("<b>");
    expect(returns.html).toContain("teslim edildiği günden itibaren 14 gün içinde");
    expect(returns.html).toContain("Örnek Kargo aracılığıyla geri gönderdiğinizde iade masrafı SATICI&#39;ya aittir.");
    expect(returns.html).toContain("Tüketici Hakem Heyetine");
    expect(returns.html).toContain("MERSİS numarası: 0123456789000015");
    expect((await s.get("/api/legal/yok-boyle")).status).toBe(404);
  });

  it("refuses orders while a fact is missing or the market has no texts yet", async () => {
    const missing = await shop({ ...SELLER, returnAddress: "", phone: "" });
    expect((await missing.get("/api/legal")).body).toMatchObject({ ready: false, missing: ["phone", "returnAddress"], version: null });
    expect((await missing.checkout(missing.lines)).body.error).toBe("Satış koşulları için işletme bilgileri eksik.");
    expect((await missing.get("/api/legal/cayma-iade")).status).toBe(404);

    const none = await shop(null);
    expect((await none.get("/api/legal")).body.missing).toEqual(["seller"]);
    expect((await none.checkout(none.lines)).status).toBe(503);

    const germany = await shop({ ...SELLER, country: "DE" });
    expect((await germany.get("/api/legal")).body).toMatchObject({ supported: false, missing: ["market"] });
    expect((await germany.checkout(germany.lines)).body.error).toBe("Bu ülke için satış koşulları henüz hazır değil.");
    expect(germany.stock()).toBe(5);
  });
});

describe("legal pages: the buyer accepts before ordering", () => {
  it("needs the current version, and keeps the filled texts with the order", async () => {
    const s = await shop();
    expect(await s.checkout(s.lines, { ...BUYER, accept: undefined })).toMatchObject({
      status: 400,
      body: { error: "Satış koşullarını onaylamanız gerekiyor." },
    });
    const stale = await s.checkout(s.lines, { ...BUYER, accept: "tr-2026-11-00000000" });
    expect(stale.status).toBe(409);
    expect(stale.body.basket).toBeUndefined();
    expect(s.stock()).toBe(5);

    const placed = await s.checkout(s.lines);
    expect(placed.status).toBe(201);
    const docs = s.db.prepare("SELECT doc, title, version, html FROM order_documents WHERE order_id = ? ORDER BY id").all(placed.body.number) as Array<{
      doc: string;
      html: string;
      version: string;
    }>;
    expect(docs.map((d) => d.doc)).toEqual(["on-bilgilendirme", "mesafeli-satis"]);
    expect(docs[0]!.version).toBe(await s.legalVersion());
    expect(docs[0]!.html).toContain("Ad soyad: Deniz Kaya");
    expect(docs[0]!.html).toContain("Kupa × 2: ₺500,00");
    expect(docs[0]!.html).toContain("Vergiler dahil toplam: ₺500,00");
    expect(docs[1]!.html).toContain("Madde 5: Cayma hakkı");
    expect(docs[1]!.html).toContain("Adres: Örnek Sok. 1/2, 35000 İzmir, TR");

    const page = await s.get(`/api/orders/${placed.body.ref}/documents/mesafeli-satis`);
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(page.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(page.body).toContain("<h1>Mesafeli Satış Sözleşmesi</h1>");
    expect((await s.get(`/api/orders/${"z".repeat(24)}/documents/mesafeli-satis`)).status).toBe(404);

    const detail = (await s.admin("GET", `/api/admin/orders/${placed.body.number}`, undefined)) as { documents: Array<{ id: string }> };
    expect(detail.documents.map((d) => d.id)).toEqual(["on-bilgilendirme", "mesafeli-satis"]);
  });

  it("shows the texts filled with the basket and what the buyer typed so far", async () => {
    const s = await shop();
    const r = await s.call("/api/legal/preview", {
      method: "POST",
      body: JSON.stringify({ name: "Deniz <Kaya>", city: "İzmir", lines: s.lines }),
      headers: { "Content-Type": "application/json" },
    });
    const got = (await r.json()) as { version: string; documents: Array<{ id: string; html: string }> };
    expect(got.version).toBe(await s.legalVersion());
    expect(got.documents.map((d) => d.id)).toEqual(["on-bilgilendirme", "mesafeli-satis"]);
    expect(got.documents[0]!.html).toContain("Ad soyad: Deniz &lt;Kaya&gt;");
    expect(got.documents[0]!.html).toContain("Kupa × 2: ₺500,00");
  });

  it("deletes the texts with the buyer's data and with old orders", async () => {
    const s = await shop();
    const placed = await s.checkout(s.lines);
    await s.admin("PUT", `/api/admin/orders/${placed.body.number}`, { status: "cancelled" });
    await s.admin("POST", "/api/admin/privacy/erase", { items: [{ part: "orders", id: placed.body.number }] });
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM order_documents").get()).toEqual({ n: 0 });

    const old = await s.checkout(s.lines);
    await s.admin("PUT", `/api/admin/orders/${old.body.number}`, { status: "cancelled" });
    s.db.prepare("UPDATE orders SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 10 * 365 * 86_400_000).toISOString(), old.body.number);
    await s.app.scheduled({}, s.env, {});
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM order_documents").get()).toEqual({ n: 0 });
  });

  it("links the accepted texts from the confirmation email", async () => {
    const s = await shop();
    s.testPayments();
    s.testMail({ notify: "" });
    const placed = (await s.checkout([{ item: s.mug, qty: 1, price: 25000 }])).body;
    await s.pay(placed.ref, { return: "/siparis/" });
    await s.event({ id: "evt_1", type: "paid", session: s.sessionOf(placed.ref), amount: 25000, currency: "TRY" });
    const mail = s.outbox[0]!;
    expect(mail.text).toContain(`Onayladığınız metinler:\nÖn Bilgilendirme Formu: https://shop.example/api/orders/${placed.ref}/documents/on-bilgilendirme`);
    expect(mail.html).toContain(`href="https://shop.example/api/orders/${placed.ref}/documents/mesafeli-satis"`);
  });
});

describe("legal pages: other markets", () => {
  it("uses the UK cancellation wording and model form, and the returns cost the shop chose", async () => {
    const s = await shop({ ...SELLER, country: "GB", companyName: "Mug Shop Ltd", companyNumber: "12345678", returnShipping: "buyer", returnDays: 30 });
    const overview = (await s.get("/api/legal")).body;
    expect(overview.documents.map((d: { id: string }) => d.id)).toEqual(["terms", "returns"]);
    const returns = (await s.get("/api/legal/returns")).body.html;
    expect(returns).toContain("You can cancel your order within 30 days without giving a reason.");
    expect(returns).toContain("This is longer than the 14 days the law requires.");
    expect(returns).toContain("You pay the direct cost of returning the goods.");
    expect(returns).toContain("Model cancellation form");
    expect(returns).toContain("Consumer Rights Act 2015");
    const placed = await s.checkout(s.lines);
    expect(placed.status).toBe(201);
    const terms = s.db.prepare("SELECT html FROM order_documents WHERE doc = 'terms'").get() as { html: string };
    expect(terms.html).toContain("Kupa Dükkanı is a trading name of Mug Shop Ltd.");
  });

  it("uses withdrawal for Ireland, and needs no acceptance for a US returns policy", async () => {
    const ie = await shop({ ...SELLER, country: "IE", returnShipping: "seller" });
    const html = (await ie.get("/api/legal/returns")).body.html;
    expect(html).toContain("Your right of withdrawal");
    expect(html).toContain("Model withdrawal form");
    expect(html).toContain("We pay the cost of returning the goods.");

    const us = await shop({ ...SELLER, country: "US", returnShipping: "buyer" });
    expect((await us.get("/api/legal")).body.documents).toEqual([{ id: "returns", title: "Returns and refunds", perOrder: false, accept: false }]);
    expect((await us.checkout(us.lines, { ...BUYER, accept: undefined })).status).toBe(201);
  });
});

describe("legal pages: the panel's side", () => {
  const draft = {
    business: { name: "Kupa Dükkanı", country: "TR" },
    legal: { companyName: "Kupa Ltd. Şti.", companyNumber: null, registeredAddress: null, vatNumber: "123" },
    contact: { email: "destek@shop.example", phone: "+90 232 000 00 00", address: "İzmir" },
    shop: { returnDays: 20, returnAddress: null, returnShipping: null, returnCarrier: null, deliveryDays: 3, shippingFee: 79, shipTo: "domestic" },
  };

  it("names the missing facts and the business's own duties", () => {
    const terms = saleTerms(draft);
    expect(terms.market).toBe("tr");
    expect(terms.missing).toEqual([{ fact: "returnAddress", field: "shop.returnAddress" }]);
    expect(terms.duties.join(" ")).toContain("ETBİS");
    expect(terms.duties.join(" ")).toContain("İYS");
    expect(saleTerms({ business: { country: "DE" } }).missing).toEqual([{ fact: "market", field: "business.country" }]);
  });

  it("sends the seller's facts to the Worker of a shop only", () => {
    const facts = sellerFacts(draft);
    expect(facts).toMatchObject({ address: "İzmir", returnDays: 20, deliveryDays: 3, vatNumber: "123" });
    const record = { product: "ecommerce" as const, secrets: [], optionalSecrets: [] };
    const shopCfg = appWranglerConfig({
      workerName: "x",
      compatibilityDate: "2026-01-01",
      plan: appPlanFor(PRODUCTS.ecommerce, record as never, "TR", facts),
      resources: {},
    }) as { vars: Record<string, string> };
    expect(JSON.parse(shopCfg.vars.ARKE_SELLER!)).toEqual(facts);
    const booking = appWranglerConfig({
      workerName: "x",
      compatibilityDate: "2026-01-01",
      plan: appPlanFor(PRODUCTS.booking, { ...record, product: "booking" } as never, "TR", facts),
      resources: {},
    }) as { vars: Record<string, string> };
    expect(booking.vars.ARKE_SELLER).toBeUndefined();
  });
});
