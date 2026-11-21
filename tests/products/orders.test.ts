import { describe, expect, it } from "vitest";
import { BUYER, shopApp } from "./shop-env.js";

type Shop = Awaited<ReturnType<typeof shopApp>>;

async function stockOf(shop: Shop, table: "catalog_items" | "catalog_variants", id: number) {
  return (shop.db.prepare(`SELECT stock FROM ${table} WHERE id = ?`).get(id) as { stock: number | null }).stock;
}

async function shopWithGoods() {
  const shop = await shopApp();
  const mug = (await shop.admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000, stock: 3 })) as { id: number };
  const tee = (await shop.admin("POST", "/api/admin/catalog/items", {
    name: "Tişört",
    price: 40000,
    variants: [
      { label: "S", stock: 1, sku: "TS-S" },
      { label: "M", price: 45000 },
    ],
  })) as { id: number };
  const book = (await shop.admin("POST", "/api/admin/catalog/items", { name: "Kitap", price: 9000 })) as { id: number };
  return { ...shop, mug: mug.id, tee: tee.id, book: book.id };
}

describe("orders part: checkout holds stock and records the order", () => {
  it("creates a pending order from the server's prices and holds tracked stock", async () => {
    const shop = await shopWithGoods();
    const r = await shop.checkout([
      { item: shop.mug, qty: 2, price: 25000 },
      { item: shop.tee, variant: 1, qty: 1, price: 40000 },
      { item: shop.tee, variant: 2, qty: 1, price: 45000 },
      { item: shop.book, qty: 4, price: 9000 },
    ]);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: "pending", currency: "TRY", total: 50000 + 40000 + 45000 + 36000 });
    expect(r.body.ref).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(Date.parse(r.body.holdUntil) - Date.now()).toBeGreaterThan(25 * 60_000);
    expect(await stockOf(shop, "catalog_items", shop.mug)).toBe(1);
    expect(await stockOf(shop, "catalog_variants", 1)).toBe(0);
    expect(await stockOf(shop, "catalog_items", shop.book)).toBeNull();

    const other = await shop.basket([{ item: shop.tee, variant: 1, qty: 1 }]);
    expect(other.body.lines[0]!.status).toBe("sold-out");

    const seen = await shop.call(`/api/orders/${r.body.ref}`);
    const view = (await seen.json()) as Record<string, unknown>;
    expect(seen.headers.get("Cache-Control")).toBe("no-store");
    expect(view).toMatchObject({ number: r.body.number, status: "pending", total: r.body.total });
    expect(JSON.stringify(view)).not.toMatch(/Deniz|example\.com|İzmir|TS-S|stock/i);
    expect((await shop.call("/api/orders/kisa")).status).toBe(404);
    expect((await shop.call(`/api/orders/${"x".repeat(24)}`)).status).toBe(404);

    const detail = (await shop.admin("GET", `/api/admin/orders/${r.body.number}`, undefined)) as Record<string, unknown> & {
      lines: Array<Record<string, unknown>>;
      events: Array<Record<string, unknown>>;
      address: Record<string, unknown>;
    };
    expect(detail).toMatchObject({ name: "Deniz Kaya", email: "deniz@example.com", phone: "+90 532 000 00 00", note: "Kapıya bırakın.", next: ["cancelled"] });
    expect(detail.address).toEqual({ line1: "Örnek Sok. 1/2", line2: "", city: "İzmir", region: "", postcode: "35000", country: "TR" });
    expect(detail.lines.map((l) => [l.name, l.variantLabel, l.sku, l.qty, l.unitPrice, l.lineTotal])).toEqual([
      ["Kupa", "", "", 2, 25000, 50000],
      ["Tişört", "S", "TS-S", 1, 40000, 40000],
      ["Tişört", "M", "", 1, 45000, 45000],
      ["Kitap", "", "", 4, 9000, 36000],
    ]);
    expect(detail.events.map((e) => [e.status, e.source])).toEqual([["pending", "checkout"]]);
  });

  it("refuses a basket the visitor has not seen as it is now, and never oversells the last item", async () => {
    const shop = await shopWithGoods();
    const stale = await shop.checkout([{ item: shop.mug, qty: 1, price: 1 }]);
    expect(stale.status).toBe(409);
    expect(stale.body.basket!.lines[0]).toMatchObject({ status: "price-changed", unitPrice: 25000 });
    expect(JSON.stringify(stale.body.basket)).not.toMatch(/tracked|sku/);
    expect((await shop.checkout([{ item: shop.mug, qty: 5, price: 25000 }])).body.basket!.lines[0]!.status).toBe("reduced");
    expect((await shop.checkout([{ item: 424242, qty: 1 }])).status).toBe(409);
    expect((await shop.checkout([])).status).toBe(409);
    expect(await stockOf(shop, "catalog_items", shop.mug)).toBe(3);

    const first = await shop.checkout([{ item: shop.tee, variant: 1, qty: 1, price: 40000 }], BUYER, "2.2.2.2");
    const second = await shop.checkout([{ item: shop.tee, variant: 1, qty: 1, price: 40000 }], BUYER, "3.3.3.3");
    expect([first.status, second.status]).toEqual([201, 409]);
    expect(second.body.basket!.lines[0]!.status).toBe("sold-out");
    expect(await stockOf(shop, "catalog_variants", 1)).toBe(0);
    const count = shop.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number };
    expect(count.n).toBe(1);
  });

  it("gives back a part-taken hold when one line runs out at the same moment", async () => {
    const shop = await shopWithGoods();
    const taken = await shop.flow.takeStock(shop.env, [
      { item: shop.mug, variant: null, qty: 2, tracked: true },
      { item: shop.tee, variant: 1, qty: 2, tracked: true },
    ]);
    expect(taken).toBe(false);
    expect(await stockOf(shop, "catalog_items", shop.mug)).toBe(3);
    expect(await stockOf(shop, "catalog_variants", 1)).toBe(1);
  });

  it("checks the buyer's details, ignores bots and limits checkouts per visitor", async () => {
    const shop = await shopWithGoods();
    const lines = [{ item: shop.book, qty: 1, price: 9000 }];
    for (const bad of [
      { ...BUYER, name: "" },
      { ...BUYER, email: "deniz" },
      { ...BUYER, phone: "telefon" },
      { ...BUYER, line1: "" },
      { ...BUYER, city: "" },
      { ...BUYER, country: "Türkiye" },
      { ...BUYER, note: "x".repeat(1001) },
    ])
      expect((await shop.checkout(lines, bad)).status, JSON.stringify(bad).slice(0, 60)).toBe(400);
    expect((await shop.checkout(lines, { ...BUYER, country: "gb" })).status).toBe(201);
    const bot = await shop.checkout(lines, { ...BUYER, website: "http://spam.example" }, "9.9.9.9");
    expect(bot).toMatchObject({ status: 200, body: { ok: true } });
    expect((shop.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number }).n).toBe(1);
    let last = 201;
    for (let n = 0; n < 10; n++) last = (await shop.checkout(lines, BUYER, "4.4.4.4")).status;
    expect(last).toBe(201);
    expect((await shop.checkout(lines, BUYER, "4.4.4.4")).status).toBe(429);
  });
});

describe("orders part: statuses, the payment window and the admin screen", () => {
  it("cancels an unpaid order when the payment window ends and puts its stock back", async () => {
    const shop = await shopWithGoods();
    const a = await shop.checkout([{ item: shop.mug, qty: 2, price: 25000 }]);
    const b = await shop.checkout([{ item: shop.tee, variant: 1, qty: 1, price: 40000 }], BUYER, "5.5.5.5");
    shop.db.prepare("UPDATE orders SET hold_until = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), a.body.number);
    expect((await shop.basket([{ item: shop.mug, qty: 3 }])).body.lines[0]!.status).toBe("ok");
    expect(await stockOf(shop, "catalog_items", shop.mug)).toBe(3);
    const view = (await (await shop.call(`/api/orders/${a.body.ref}`)).json()) as { status: string; holdUntil: string | null };
    expect(view).toMatchObject({ status: "cancelled", holdUntil: null });

    shop.db.prepare("UPDATE orders SET hold_until = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), b.body.number);
    await shop.app.scheduled({}, shop.env, {});
    expect(await stockOf(shop, "catalog_variants", 1)).toBe(1);
    const events = shop.db.prepare("SELECT order_id, status, source FROM order_events WHERE status = 'cancelled' ORDER BY order_id").all();
    expect(events).toEqual([
      { order_id: a.body.number, status: "cancelled", source: "expiry" },
      { order_id: b.body.number, status: "cancelled", source: "expiry" },
    ]);
    expect(await shop.flow.releaseExpired(shop.env)).toBe(0);
    expect(await stockOf(shop, "catalog_variants", 1)).toBe(1);
  });

  it("lets the business move an order only along its path and records every step", async () => {
    const shop = await shopWithGoods();
    const a = await shop.checkout([{ item: shop.mug, qty: 1, price: 25000 }]);
    const b = await shop.checkout([{ item: shop.mug, qty: 1, price: 25000 }], BUYER, "6.6.6.6");
    const put = (id: number, status: string, note?: string) => shop.admin("PUT", `/api/admin/orders/${id}`, { status, note }) as Promise<Record<string, unknown>>;

    expect(await put(a.body.number, "paid")).toMatchObject({ error: "Bu durum değişikliği yapılamaz." });
    expect(await put(a.body.number, "shipped")).toMatchObject({ error: "Bu durum değişikliği yapılamaz." });
    expect(await put(a.body.number, "lost")).toMatchObject({ error: "Durum geçersiz." });
    expect(await put(9999, "cancelled")).toMatchObject({ error: "Sipariş bulunamadı." });

    expect(await put(b.body.number, "cancelled", "Müşteri vazgeçti")).toMatchObject({ ok: true, from: "pending", status: "cancelled" });
    expect(await stockOf(shop, "catalog_items", shop.mug)).toBe(2);
    expect(await put(b.body.number, "cancelled")).toMatchObject({ error: "Bu durum değişikliği yapılamaz." });

    await shop.flow.moveOrder(shop.env, a.body.number, "paid", { source: "provider" });
    expect(await put(a.body.number, "cancelled")).toMatchObject({ error: "Bu durum değişikliği yapılamaz." });
    expect(await put(a.body.number, "refunded")).toMatchObject({ error: "Bu durum değişikliği yapılamaz." });
    expect(await stockOf(shop, "catalog_items", shop.mug)).toBe(2);
    shop.db.prepare("UPDATE orders SET hold_until = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), a.body.number);
    expect(await shop.flow.releaseExpired(shop.env)).toBe(0);

    const list = (await shop.admin("GET", "/api/admin/orders", undefined)) as { toShip: number; orders: Array<Record<string, unknown>> };
    expect(list.toShip).toBe(1);
    expect(list.orders.map((o) => [o.id, o.status, o.count, o.total])).toEqual([
      [b.body.number, "cancelled", 1, 25000],
      [a.body.number, "paid", 1, 25000],
    ]);
    const paid = (await shop.admin("GET", "/api/admin/orders?status=paid", undefined)) as { orders: unknown[] };
    expect(paid.orders).toHaveLength(1);

    expect(await put(a.body.number, "shipped", "Kargo: 123")).toMatchObject({ ok: true, status: "shipped" });
    expect(await put(a.body.number, "delivered")).toMatchObject({ ok: true, status: "delivered" });
    const detail = (await shop.admin("GET", `/api/admin/orders/${a.body.number}`, undefined)) as { next: string[]; events: Array<Record<string, unknown>> };
    expect(detail.next).toEqual([]);
    expect(detail.events.map((e) => [e.status, e.source, e.note])).toEqual([
      ["pending", "checkout", ""],
      ["paid", "provider", ""],
      ["shipped", "admin", "Kargo: 123"],
      ["delivered", "admin", ""],
    ]);
    expect((await shop.call("/api/admin/orders")).status).toBe(401);
  });

  it("finds, erases and finally deletes a buyer's order data", async () => {
    const shop = await shopWithGoods();
    const a = await shop.checkout([{ item: shop.book, qty: 1, price: 9000 }]);
    await shop.flow.moveOrder(shop.env, a.body.number, "paid", { source: "provider" });
    const found = (await shop.admin("GET", "/api/admin/privacy/find?q=deniz@example", undefined)) as { results: Array<Record<string, unknown>> };
    expect(found.results).toEqual([
      expect.objectContaining({ part: "orders", id: a.body.number, name: "Deniz Kaya", contact: "deniz@example.com · +90 532 000 00 00" }),
    ]);
    const byPhone = (await shop.admin("GET", "/api/admin/privacy/find?q=0532 000 00", undefined)) as { results: unknown[] };
    expect(byPhone.results).toHaveLength(1);
    const erased = (await shop.admin("POST", "/api/admin/privacy/erase", { items: [{ part: "orders", id: a.body.number }] })) as { erased: number };
    expect(erased.erased).toBe(1);
    const kept = shop.db.prepare("SELECT name, email, phone, address, note, total_minor, status FROM orders").get();
    expect(kept).toEqual({ name: "", email: "", phone: "", address: "{}", note: "", total_minor: 9000, status: "paid" });
    expect(((await shop.admin("GET", "/api/admin/privacy/find?q=deniz", undefined)) as { results: unknown[] }).results).toEqual([]);

    const b = await shop.checkout([{ item: shop.book, qty: 1, price: 9000 }], BUYER, "7.7.7.7");
    const old = new Date(Date.now() - 7 * 365 * 86_400_000).toISOString();
    shop.db.prepare("UPDATE orders SET created_at = ?").run(old);
    await shop.app.scheduled({}, { ...shop.env, ARKE_RETENTION_ORDERS_DAYS: "2190" }, {});
    expect(shop.db.prepare("SELECT id, status FROM orders").all()).toEqual([{ id: b.body.number, status: "pending" }]);
    expect(shop.db.prepare("SELECT DISTINCT order_id FROM order_lines").all()).toEqual([{ order_id: b.body.number }]);
    expect(shop.db.prepare("SELECT DISTINCT order_id FROM order_events").all()).toEqual([{ order_id: b.body.number }]);
  });
});
