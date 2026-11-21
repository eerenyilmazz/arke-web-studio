import { describe, expect, it } from "vitest";
import { BUYER, shopApp } from "./shop-env.js";

async function shop(opts: { mail?: boolean; buyer?: Record<string, unknown>; stock?: number } = {}) {
  const s = await shopApp();
  s.testPayments();
  if (opts.mail !== false) s.testMail();
  const mug = (await s.admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000, stock: opts.stock ?? 5 })) as { id: number };
  const place = async (qty = 2) => {
    const placed = (await s.checkout([{ item: mug.id, qty, price: 25000 }], opts.buyer ?? BUYER)).body;
    await s.pay(placed.ref, { return: "/siparis/" });
    return placed;
  };
  const paid = async (order: { ref: string; total: number }, id = `evt_${order.ref}`) =>
    s.event({ id, type: "paid", session: s.sessionOf(order.ref), amount: order.total, currency: "TRY" });
  const notices = (order: number) =>
    s.db.prepare("SELECT kind, recipient, status, attempts FROM order_notices WHERE order_id = ? ORDER BY id").all(order);
  const due = () => s.db.prepare("UPDATE order_notices SET next_at = ?").run(new Date(Date.now() - 1000).toISOString());
  return { ...s, mug: mug.id, place, paid, notices, due };
}

describe("order notices: paid orders", () => {
  it("mails the buyer and the business once when an order is paid", async () => {
    const s = await shop();
    const order = await s.place();
    expect(s.outbox).toEqual([]);
    await s.paid(order);
    expect(s.outbox.map((m) => [m.to, m.subject])).toEqual([
      ["deniz@example.com", `Siparişiniz alındı (#${order.number})`],
      ["isletme@shop.example", `Yeni sipariş #${order.number} · ₺500,00`],
    ]);
    const [buyer, business] = s.outbox;
    expect(buyer).toMatchObject({ from: '"Kupa Dükkanı" <siparis@shop.example>', replyTo: "isletme@shop.example", idempotencyKey: `${order.number}:confirmed:buyer` });
    expect(buyer!.text).toContain("Merhaba Deniz Kaya,");
    expect(buyer!.text).toContain("2 × Kupa: ₺500,00");
    expect(buyer!.text).toContain("Örnek Sok. 1/2\n35000 İzmir\nTR");
    expect(buyer!.text).toContain(`Siparişinizi görüntüleyin: https://shop.example/siparis/?order=${order.ref}`);
    expect(buyer!.text).not.toContain("+90 532");
    expect(business!.replyTo).toBe("deniz@example.com");
    expect(business!.text).toContain("+90 532 000 00 00");
    expect(business!.text).toContain("Not: Kapıya bırakın.");
    expect(business!.text).toContain("Yönetim ekranında açın: https://shop.example/admin");

    await s.paid(order);
    await s.paid(order, "evt_again");
    expect(s.outbox).toHaveLength(2);
    expect(s.notices(order.number)).toEqual([
      { kind: "confirmed", recipient: "buyer", status: "sent", attempts: 1 },
      { kind: "new-order", recipient: "business", status: "sent", attempts: 1 },
    ]);
  });

  it("escapes what the buyer typed, and writes in English for an English shop", async () => {
    const s = await shop({ buyer: { ...BUYER, name: '<img src=x onerror="alert(1)">', note: "<b>hi</b>" } });
    Object.assign(s.env, { ARKE_LOCALE: "en-GB" });
    const order = await s.place();
    await s.paid(order);
    const [buyer, business] = s.outbox;
    expect(buyer!.subject).toBe(`Order confirmed (#${order.number})`);
    expect(buyer!.html).not.toContain("<img");
    expect(buyer!.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(business!.html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(buyer!.text).toContain("Total: TRY");
  });

  it("sends nothing while mail is not set up, nor the business mail without its address", async () => {
    const s = await shop({ mail: false });
    const first = await s.place(1);
    await s.paid(first);
    expect(s.notices(first.number)).toEqual([]);
    s.testMail({ from: "not an address" });
    await s.paid(first, "evt_x");
    expect(s.notices(first.number)).toEqual([]);
    s.testMail({ notify: "" });
    const second = await s.place(1);
    await s.paid(second);
    expect(s.outbox.map((m) => m.to)).toEqual(["deniz@example.com", "deniz@example.com"]);
    expect(s.notices(second.number)).toEqual([{ kind: "confirmed", recipient: "buyer", status: "sent", attempts: 1 }]);
  });
});

describe("order notices: later steps", () => {
  it("mails the tracking link on dispatch, and the refund, but not delivery", async () => {
    const s = await shop();
    const order = await s.place();
    await s.paid(order);
    const id = order.number;
    expect(await s.admin("PUT", `/api/admin/orders/${id}`, { status: "shipped", tracking: "http://kargo.example/1" })).toMatchObject({
      error: "Kargo takip bağlantısı geçersiz.",
    });
    await s.admin("PUT", `/api/admin/orders/${id}`, { status: "shipped", tracking: "https://kargo.example/takip?no=42" });
    const shipped = s.outbox.at(-1)!;
    expect(shipped.subject).toBe(`Siparişiniz kargoya verildi (#${id})`);
    expect(shipped.text).toContain("Kargonuzu takip edin: https://kargo.example/takip?no=42");
    expect(((await s.admin("GET", `/api/admin/orders/${id}`, undefined)) as { tracking: string }).tracking).toBe("https://kargo.example/takip?no=42");
    await s.admin("PUT", `/api/admin/orders/${id}`, { status: "delivered" });
    expect(s.outbox).toHaveLength(3);
    await s.admin("POST", `/api/admin/orders/${id}/refund`, {});
    expect(s.outbox.at(-1)!.subject).toBe(`Siparişinizin ücreti iade edildi (#${id})`);
    expect(s.outbox).toHaveLength(4);
  });

  it("mails a cancellation by the business, never one by the clock", async () => {
    const s = await shop();
    const cancelled = await s.place(1);
    await s.admin("PUT", `/api/admin/orders/${cancelled.number}`, { status: "cancelled" });
    expect(s.outbox.map((m) => m.subject)).toEqual([`Siparişiniz iptal edildi (#${cancelled.number})`]);
    const expired = await s.place(1);
    s.db.prepare("UPDATE orders SET hold_until = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), expired.number);
    await s.flow.releaseExpired(s.env);
    await s.app.scheduled({}, s.env, {});
    expect(s.outbox).toHaveLength(1);
  });

  it("tells the buyer when a late payment had to be refunded", async () => {
    const s = await shop({ stock: 2 });
    const order = await s.place();
    s.db.prepare("UPDATE orders SET hold_until = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), order.number);
    await s.flow.releaseExpired(s.env);
    await s.admin("PUT", `/api/admin/catalog/items/${s.mug}`, { name: "Kupa", price: 25000, stock: 1 });
    expect((await s.paid(order)).body.outcome).toBe("refunded-late");
    expect(s.outbox.map((m) => m.subject)).toEqual([`Ödemeniz iade edildi (#${order.number})`]);
  });
});

describe("order notices: when sending fails", () => {
  it("tries again later with the same key, gives up after five tries, and shows it on the admin screen", async () => {
    const s = await shop();
    s.testMail({ refuseMail: "yes", notify: "" });
    const order = await s.place();
    await s.paid(order);
    expect(s.outbox).toEqual([]);
    expect(s.notices(order.number)).toEqual([{ kind: "confirmed", recipient: "buyer", status: "queued", attempts: 1 }]);
    await s.app.scheduled({}, s.env, {});
    expect(s.notices(order.number)).toEqual([{ kind: "confirmed", recipient: "buyer", status: "queued", attempts: 1 }]);

    s.testMail({ notify: "" });
    s.due();
    await s.app.scheduled({}, s.env, {});
    expect(s.outbox.map((m) => m.idempotencyKey)).toEqual([`${order.number}:confirmed:buyer`]);
    expect(s.notices(order.number)).toEqual([{ kind: "confirmed", recipient: "buyer", status: "sent", attempts: 2 }]);

    s.testMail({ refuseMail: "yes", notify: "" });
    await s.admin("PUT", `/api/admin/orders/${order.number}`, { status: "shipped" });
    for (let i = 0; i < 6; i++) {
      s.due();
      await s.app.scheduled({}, s.env, {});
    }
    expect(s.notices(order.number)).toContainEqual({ kind: "shipped", recipient: "buyer", status: "failed", attempts: 5 });
    const listed = (await s.admin("GET", `/api/admin/orders/${order.number}/notices`, undefined)) as Record<string, unknown>;
    expect(listed).toMatchObject({
      connected: true,
      notices: [
        { kind: "confirmed", recipient: "buyer", status: "sent" },
        { kind: "shipped", recipient: "buyer", status: "failed", attempts: 5, error: "test mailer refused the message" },
      ],
    });
  });

  it("skips an erased buyer, and drops notices that waited too long", async () => {
    const s = await shop({ mail: false });
    const old = await s.place(1);
    await s.paid(old);
    s.db.prepare("UPDATE order_events SET at = ? WHERE order_id = ?").run(new Date(Date.now() - 3 * 86_400_000).toISOString(), old.number);
    const erased = await s.place(1);
    await s.paid(erased);
    await s.admin("POST", "/api/admin/privacy/erase", { items: [{ part: "orders", id: erased.number }] });
    s.testMail({ notify: "" });
    await s.app.scheduled({}, s.env, {});
    expect(s.outbox).toEqual([]);
    expect(s.notices(old.number)).toEqual([]);
    expect(s.notices(erased.number)).toEqual([{ kind: "confirmed", recipient: "buyer", status: "skipped", attempts: 1 }]);

    s.db.prepare("DELETE FROM orders WHERE id = ?").run(erased.number);
    await s.app.scheduled({}, s.env, {});
    expect(s.notices(erased.number)).toEqual([]);
  });
});
