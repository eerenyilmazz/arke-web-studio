import { describe, expect, it } from "vitest";
import { BUYER, SELLER, shopApp } from "./shop-env.js";

async function shopWith(settings: Record<string, unknown>) {
  const shop = await shopApp();
  shop.env.ARKE_SELLER = JSON.stringify({ ...SELLER, ...settings });
  const mug = (await shop.admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000, stock: 20 })) as { id: number };
  const lines = (qty: number) => [{ item: mug.id, qty, price: 25000 }];
  return { ...shop, mug: mug.id, lines };
}

const FLAT = { shippingFee: 7900, freeShippingOver: 100000, shipTo: "domestic" };

describe("shop settings: the delivery charge", () => {
  it("adds the charge to the basket and drops it from the free-delivery amount", async () => {
    const shop = await shopWith(FLAT);
    expect((await shop.basket(shop.lines(2))).body).toMatchObject({ subtotal: 50000, delivery: 7900, total: 57900, shipping: { fee: 7900, freeOver: 100000 } });
    expect((await shop.basket(shop.lines(4))).body).toMatchObject({ subtotal: 100000, delivery: 0, total: 100000 });
    expect((await shop.basket([])).body).toMatchObject({ delivery: 0, total: 0 });
    const free = await shopWith({ shippingFee: 0, freeShippingOver: null });
    expect((await free.basket(free.lines(1))).body).toMatchObject({ delivery: 0, total: 25000 });
  });

  it("charges it on the order, in its terms and to the payment, and refuses a charge the buyer did not see", async () => {
    const shop = await shopWith(FLAT);
    const stale = await shop.checkout(shop.lines(2), { ...BUYER, delivery: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.basket).toMatchObject({ delivery: 7900, total: 57900 });
    const placed = await shop.checkout(shop.lines(2), { ...BUYER, delivery: 7900 });
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({ subtotal: 50000, delivery: 7900, total: 57900 });
    expect(shop.db.prepare("SELECT subtotal_minor, delivery_minor, total_minor FROM orders WHERE id = ?").get(placed.body.number)).toEqual({
      subtotal_minor: 50000,
      delivery_minor: 7900,
      total_minor: 57900,
    });
    const doc = shop.db.prepare("SELECT html FROM order_documents WHERE doc = 'on-bilgilendirme'").get() as { html: string };
    expect(doc.html).toContain("Teslimat ücreti: ₺79,00");
    expect(doc.html).toContain("Vergiler dahil toplam: ₺579,00");
    expect(doc.html).toContain("SATICI yalnızca Türkiye içindeki adreslere teslimat yapar.");
    expect((await (await shop.call(`/api/orders/${placed.body.ref}`)).json()) as Record<string, unknown>).toMatchObject({ delivery: 7900, total: 57900 });
  });

  it("refuses orders until the charge is set, and lets the shop owner change it in the admin screen", async () => {
    const shop = await shopWith({ shippingFee: null, freeShippingOver: null, shipTo: "domestic" });
    expect((await shop.basket(shop.lines(1))).body.delivery).toBeNull();
    const refused = await shop.checkout(shop.lines(1));
    expect(refused.status).toBe(503);
    expect(refused.body.error).toBe("Kargo ücreti henüz ayarlanmadı.");

    expect((await shop.call("/api/admin/shop-settings", { method: "PUT", body: "{}" })).status).toBe(401);
    expect((await shop.admin("PUT", "/api/admin/shop-settings", { shippingFee: null })) as { error: string }).toEqual({
      error: "Kargo ücretini yazın; kargo ücretsizse 0 yazın.",
    });
    expect((await shop.admin("PUT", "/api/admin/shop-settings", { shippingFee: -1 })) as { error: string }).toEqual({ error: "Tutar geçersiz." });
    expect(await shop.admin("PUT", "/api/admin/shop-settings", { shippingFee: 4900, freeShippingOver: 50000, corporateInvoice: true })).toMatchObject({
      shippingFee: 4900,
      freeShippingOver: 50000,
      corporateInvoice: true,
      shipTo: "domestic",
    });
    expect((await (await shop.call("/api/shop")).json()) as Record<string, unknown>).toEqual({
      country: "TR",
      currency: "TRY",
      shipTo: "domestic",
      shippingFee: 4900,
      freeShippingOver: 50000,
      corporateInvoice: true,
      deliveryDays: 3,
      returnDays: 14,
    });
    expect((await shop.basket(shop.lines(1))).body).toMatchObject({ delivery: 4900, total: 29900 });
    expect((await shop.basket(shop.lines(2))).body).toMatchObject({ delivery: 0, total: 50000 });
    expect(await shop.admin("PUT", "/api/admin/shop-settings", { shippingFee: 0, freeShippingOver: 50000 })).toMatchObject({
      shippingFee: 0,
      freeShippingOver: null,
    });
    expect((await shop.checkout(shop.lines(1))).body).toMatchObject({ delivery: 0, total: 25000 });
  });
});

describe("shop settings: where the shop delivers and company invoices", () => {
  it("refuses an address abroad for a shop that delivers only within its country", async () => {
    const shop = await shopWith(FLAT);
    const abroad = await shop.checkout(shop.lines(1), { ...BUYER, country: "DE" });
    expect(abroad.status).toBe(400);
    expect(abroad.body.error).toBe("Bu mağaza yurt dışına gönderim yapmıyor.");
    expect(shop.db.prepare("SELECT COUNT(*) AS n FROM orders").get()).toEqual({ n: 0 });
    expect((await shop.checkout(shop.lines(1), { ...BUYER, country: "TR" })).status).toBe(201);
    const world = await shopWith({ ...FLAT, shipTo: "international" });
    expect((await world.checkout(world.lines(1), { ...BUYER, country: "DE" })).status).toBe(201);
  });

  it("keeps company invoice details only when the shop asks for them, shows them to the business and erases them", async () => {
    const off = await shopWith(FLAT);
    const ignored = await off.checkout(off.lines(1), { ...BUYER, invoiceCompany: "Deniz Ltd.", invoiceTaxNumber: "1234567890" });
    expect(off.db.prepare("SELECT invoice FROM orders WHERE id = ?").get(ignored.body.number)).toEqual({ invoice: "{}" });

    const shop = await shopWith({ ...FLAT, corporateInvoice: true });
    expect((await shop.checkout(shop.lines(1), { ...BUYER, invoiceCompany: "Deniz Ltd." })).body.error).toBe(
      "Şirket adına fatura için unvan ve vergi numarası gerekli.",
    );
    expect((await shop.checkout(shop.lines(1), { ...BUYER, invoiceCompany: "Deniz Ltd.", invoiceTaxNumber: "1" })).body.error).toBe("Vergi numarası geçersiz.");
    const placed = await shop.checkout(shop.lines(1), { ...BUYER, invoiceCompany: "Deniz Ltd.", invoiceTaxOffice: "Konak", invoiceTaxNumber: "1234567890" });
    expect(placed.status).toBe(201);
    expect((await shop.admin("GET", `/api/admin/orders/${placed.body.number}`, undefined)) as Record<string, unknown>).toMatchObject({
      invoice: { company: "Deniz Ltd.", taxOffice: "Konak", taxNumber: "1234567890" },
    });
    const plain = await shop.checkout(shop.lines(1), BUYER, "2.2.2.2");
    expect(shop.db.prepare("SELECT invoice FROM orders WHERE id = ?").get(plain.body.number)).toEqual({ invoice: "{}" });

    await shop.admin("POST", "/api/admin/privacy/erase", { items: [{ part: "orders", id: placed.body.number }] });
    expect(shop.db.prepare("SELECT invoice FROM orders WHERE id = ?").get(placed.body.number)).toEqual({ invoice: "{}" });
  });
});
