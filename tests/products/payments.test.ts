import { describe, expect, it } from "vitest";
import { BUYER, shopApp } from "./shop-env.js";

async function shopWithOrder() {
  const shop = await shopApp();
  const mug = (await shop.admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000, stock: 2 })) as { id: number };
  const placed = await shop.checkout([{ item: mug.id, qty: 2, price: 25000 }]);
  const order = placed.body;
  const stock = () => (shop.db.prepare("SELECT stock FROM catalog_items WHERE id = ?").get(mug.id) as { stock: number }).stock;
  const status = () => (shop.db.prepare("SELECT status FROM orders WHERE id = ?").get(order.number) as { status: string }).status;
  const payment = (attempt = 1) => shop.db.prepare("SELECT status, refund_id FROM payments WHERE order_id = ? AND attempt = ?").get(order.number, attempt);
  const expire = () => shop.db.prepare("UPDATE orders SET hold_until = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), order.number);
  return { ...shop, mug: mug.id, order, stock, status, payment, expire };
}

const paidEvent = (session: string, id = "evt_1", extra: Record<string, unknown> = {}) => ({
  id,
  type: "paid",
  session,
  amount: 50000,
  currency: "TRY",
  ...extra,
});

describe("payments part: starting a payment", () => {
  it("is off until a provider and its keys are set, and the test provider only in test mode", async () => {
    const shop = await shopWithOrder();
    expect((await shop.pay(shop.order.ref)).status).toBe(503);
    Object.assign(shop.env, { ARKE_PAYMENT_PROVIDER: "test", PAYMENT_KEYS: JSON.stringify({ webhookSecret: "x" }) });
    expect((await shop.pay(shop.order.ref)).status).toBe(503);
    Object.assign(shop.env, { ARKE_PAYMENT_TEST: "on", PAYMENT_KEYS: "{bozuk" });
    expect((await shop.pay(shop.order.ref)).status).toBe(503);
    expect((await shop.event(paidEvent("x"))).status).toBe(404);
    shop.testPayments();
    expect((await shop.pay(shop.order.ref)).status).toBe(201);
  });

  it("opens one session per attempt, so a double click never starts two payments", async () => {
    const shop = await shopWithOrder();
    shop.testPayments();
    const first = await shop.pay(shop.order.ref, { return: "/siparis/" });
    expect(first.status).toBe(201);
    expect(first.body.redirectUrl).toBe(`https://shop.example/siparis/?order=${shop.order.ref}`);
    const again = await shop.pay(shop.order.ref, { return: "/siparis/" });
    expect(again).toEqual({ status: 200, body: { redirectUrl: first.body.redirectUrl } });
    expect(shop.db.prepare("SELECT COUNT(*) AS n FROM payments").get()).toEqual({ n: 1 });
    expect((await shop.pay(shop.order.ref, { return: "https://evil.example/" })).status).toBe(400);
    expect((await shop.pay(shop.order.ref, { return: "//evil.example/" })).status).toBe(400);
    expect((await shop.pay("y".repeat(24))).status).toBe(404);

    expect((await shop.event({ id: "evt_f", type: "failed", session: shop.sessionOf(shop.order.ref) })).body.outcome).toBe("failed");
    expect((await shop.pay(shop.order.ref)).status).toBe(201);
    expect(shop.payment(1)).toMatchObject({ status: "failed" });
    expect(shop.payment(2)).toMatchObject({ status: "open" });
    expect(shop.status()).toBe("pending");

    shop.expire();
    expect((await shop.pay(shop.order.ref)).body.error).toBe("Bu sipariş için ödeme alınamaz.");
  });
});

describe("payments part: provider messages", () => {
  it("marks an order paid only on a signed message with the right amount, and only once", async () => {
    const shop = await shopWithOrder();
    shop.testPayments();
    await shop.pay(shop.order.ref);
    const session = shop.sessionOf(shop.order.ref);
    expect((await shop.event(paidEvent(session), "yanlis-anahtar")).status).toBe(401);
    const raw = await shop.call("/api/payments/test/webhook", { method: "POST", body: JSON.stringify(paidEvent(session)) });
    expect(raw.status).toBe(401);
    expect(shop.status()).toBe("pending");

    expect((await shop.event(paidEvent(session, "evt_low", { amount: 100 }))).body.outcome).toBe("mismatch");
    expect((await shop.event(paidEvent(session, "evt_eur", { currency: "EUR" }))).body.outcome).toBe("mismatch");
    expect((await shop.event(paidEvent("test_bilinmeyen", "evt_unknown"))).body.outcome).toBe("unknown-session");
    expect(shop.status()).toBe("pending");

    expect((await shop.event(paidEvent(session))).body).toEqual({ ok: true, outcome: "paid" });
    expect(shop.status()).toBe("paid");
    expect(shop.payment()).toMatchObject({ status: "paid" });
    expect((await shop.event(paidEvent(session))).body).toEqual({ ok: true, duplicate: true, outcome: "paid" });
    expect((await shop.event(paidEvent(session, "evt_2"))).body.outcome).toBe("already-paid");
    expect(shop.stock()).toBe(0);
    const events = shop.db.prepare("SELECT status, source FROM order_events WHERE order_id = ? ORDER BY id").all(shop.order.number);
    expect(events).toEqual([
      { status: "pending", source: "checkout" },
      { status: "paid", source: "provider" },
    ]);
  });

  it("takes the stock again for a payment that arrives after the time ran out, or refunds it when the stock is gone", async () => {
    const shop = await shopWithOrder();
    shop.testPayments();
    await shop.pay(shop.order.ref);
    shop.expire();
    await shop.flow.releaseExpired(shop.env);
    expect([shop.status(), shop.stock()]).toEqual(["cancelled", 2]);
    expect((await shop.event(paidEvent(shop.sessionOf(shop.order.ref)))).body.outcome).toBe("paid-late");
    expect([shop.status(), shop.stock()]).toEqual(["paid", 0]);

    const other = await shopWithOrder();
    other.testPayments();
    await other.pay(other.order.ref);
    other.expire();
    await other.flow.releaseExpired(other.env);
    await other.admin("PUT", `/api/admin/catalog/items/${other.mug}`, { name: "Kupa", price: 25000, stock: 1 });
    expect((await other.event(paidEvent(other.sessionOf(other.order.ref)))).body.outcome).toBe("refunded-late");
    expect([other.status(), other.stock()]).toEqual(["cancelled", 1]);
    expect(other.payment()).toMatchObject({ status: "refunded", refund_id: `test_refund_${other.order.ref}:refund:1` });
    const last = other.db.prepare("SELECT status, source FROM order_events WHERE order_id = ? ORDER BY id DESC LIMIT 1").get(other.order.number);
    expect(last).toEqual({ status: "cancelled", source: "late-refund" });
  });

  it("refunds a second payment for an order that is already paid", async () => {
    const shop = await shopWithOrder();
    shop.testPayments();
    await shop.pay(shop.order.ref);
    await shop.event({ id: "evt_f", type: "failed", session: shop.sessionOf(shop.order.ref, 1) });
    await shop.pay(shop.order.ref);
    expect((await shop.event(paidEvent(shop.sessionOf(shop.order.ref, 2), "evt_a"))).body.outcome).toBe("paid");
    expect((await shop.event(paidEvent(shop.sessionOf(shop.order.ref, 1), "evt_b"))).body.outcome).toBe("refunded-double");
    expect(shop.payment(1)).toMatchObject({ status: "refunded" });
    expect(shop.payment(2)).toMatchObject({ status: "paid" });
    expect(shop.status()).toBe("paid");
  });
});

describe("payments part: refunds from the admin screen", () => {
  it("refunds through the provider and records it, and refuses when it cannot", async () => {
    const shop = await shopWithOrder();
    shop.testPayments();
    const id = shop.order.number;
    expect(await shop.admin("POST", `/api/admin/orders/${id}/refund`, {})).toMatchObject({ error: "Bu sipariş iade edilemez." });
    await shop.pay(shop.order.ref);
    await shop.event(paidEvent(shop.sessionOf(shop.order.ref)));
    await shop.admin("PUT", `/api/admin/orders/${id}`, { status: "shipped" });

    const listed = (await shop.admin("GET", `/api/admin/orders/${id}/payments`, undefined)) as Record<string, unknown>;
    expect(listed).toMatchObject({ connected: true, refundable: true, payments: [{ attempt: 1, provider: "test", status: "paid", amount: 50000 }] });

    shop.testPayments({ refuseRefunds: "yes" });
    expect(await shop.admin("POST", `/api/admin/orders/${id}/refund`, {})).toMatchObject({
      error: "İade ödeme sağlayıcısında yapılamadı. Biraz sonra tekrar deneyin.",
    });
    expect(shop.status()).toBe("shipped");

    shop.testPayments();
    expect(await shop.admin("POST", `/api/admin/orders/${id}/refund`, {})).toMatchObject({ ok: true, status: "refunded" });
    expect(shop.status()).toBe("refunded");
    expect(shop.payment()).toMatchObject({ status: "refunded", refund_id: `test_refund_${shop.order.ref}:refund:1` });
    expect(shop.stock()).toBe(0);
    expect(await shop.admin("POST", `/api/admin/orders/${id}/refund`, {})).toMatchObject({ error: "Bu sipariş iade edilemez." });
    expect((await shop.event({ id: "evt_r", type: "refunded", session: shop.sessionOf(shop.order.ref) })).body.outcome).toBe("refunded");
    const sources = shop.db.prepare("SELECT source, note FROM order_events WHERE order_id = ? AND status = 'refunded'").all(id);
    expect(sources).toEqual([{ source: "admin", note: `test_refund_${shop.order.ref}:refund:1` }]);
  });

  it("follows a refund the business made in the provider's own dashboard", async () => {
    const shop = await shopWithOrder();
    shop.testPayments();
    await shop.pay(shop.order.ref);
    const session = shop.sessionOf(shop.order.ref);
    await shop.event(paidEvent(session));
    expect((await shop.event({ id: "evt_r", type: "refunded", session })).body.outcome).toBe("refunded");
    expect(shop.status()).toBe("refunded");
    const placedAgain = await shop.checkout([{ item: shop.mug, qty: 1 }], BUYER, "8.8.8.8");
    expect(placedAgain.status).toBe(409);
  });
});

describe("payments part: the test payment page on the preview", () => {
  it("lets a person pay or decline a test order without a webhook secret, records the test mode, and is off otherwise", async () => {
    const shop = await shopWithOrder();
    Object.assign(shop.env, { ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on" });
    const started = await shop.pay(shop.order.ref, { return: "/siparis/" });
    expect(started.status).toBe(201);
    const page = new URL(started.body.redirectUrl!);
    expect(page.pathname).toMatch(/^\/api\/payments\/test\/checkout\/test_[A-Za-z0-9_-]{8,40}$/);
    expect(shop.db.prepare("SELECT mode FROM payments WHERE order_id = ?").get(shop.order.number)).toEqual({ mode: "test" });

    const shown = await shop.call(page.pathname);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("Content-Security-Policy")).toMatch(/form-action 'self'/);
    expect(shown.headers.get("X-Robots-Tag")).toBe("noindex");
    const html = await shown.text();
    expect(html).toContain("Test ödemesi");
    expect(html).toContain(`#${shop.order.number}`);
    expect(html).toContain('value="paid"');

    const answer = (outcome: string, origin: string | null = "https://shop.example") =>
      shop.call(page.pathname, {
        method: "POST",
        body: new URLSearchParams({ outcome }).toString(),
        headers: { "Content-Type": "application/x-www-form-urlencoded", ...(origin ? { Origin: origin } : {}) },
      });
    expect((await answer("paid", null)).status).toBe(403);
    expect((await answer("paid", "https://evil.example")).status).toBe(403);
    expect((await answer("maybe")).status).toBe(400);
    const done = await answer("paid");
    expect(done.status).toBe(303);
    expect(done.headers.get("Location")).toBe(`https://shop.example/siparis/?order=${shop.order.ref}`);
    expect(shop.status()).toBe("paid");
    expect(shop.payment(1)).toMatchObject({ status: "paid" });
    expect(shop.db.prepare("SELECT outcome FROM payment_events").all()).toEqual([{ outcome: "paid" }]);
    expect((await answer("failed")).status).toBe(303);
    expect(shop.payment(1)).toMatchObject({ status: "paid" });
    expect(await (await shop.call(page.pathname)).text()).toContain("zaten işlendi");
    expect((await shop.event(paidEvent(shop.sessionOf(shop.order.ref), "evt_x"))).status).toBe(401);

    expect((await shop.call("/api/payments/test/checkout/test_unknownsession")).status).toBe(404);
    shop.testPayments();
    expect((await shop.call(page.pathname)).status).toBe(404);
    Object.assign(shop.env, { ARKE_PAYMENT_TEST: "off" });
    delete (shop.env as Record<string, unknown>).PAYMENT_KEYS;
    expect((await shop.call(page.pathname)).status).toBe(404);
  });

  it("declines a test payment from the page, so the order stays open for another try", async () => {
    const shop = await shopWithOrder();
    Object.assign(shop.env, { ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on" });
    const page = new URL((await shop.pay(shop.order.ref)).body.redirectUrl!);
    const r = await shop.call(page.pathname, {
      method: "POST",
      body: "outcome=failed",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://shop.example" },
    });
    expect(r.status).toBe(303);
    expect(r.headers.get("Location")).toBe(`https://shop.example/order/?order=${shop.order.ref}`);
    expect(shop.payment(1)).toMatchObject({ status: "failed" });
    expect(shop.status()).toBe("pending");
    expect((await shop.pay(shop.order.ref)).status).toBe(201);
  });
});
