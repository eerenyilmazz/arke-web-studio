import { HttpError, clientKey, cutoffIso, json, limit, nowIso, privacySettings, readJson, text } from "./core.js";
import { giveBack, moveOrder, releaseExpired, takeStock } from "./order-flow.js";
import { activeProvider } from "./payment-providers.js";

const PAY_LIMIT = 20;
const PAY_WINDOW_SECONDS = 600;
const MAX_ATTEMPTS = 10;
const WEBHOOK_LIMIT_BYTES = 64 * 1024;
const DEFAULT_RETURN = "/order/";
const REFUNDABLE = ["paid", "shipped", "delivered"];
const ADMIN_REFUND = { paid: ["refunded"], shipped: ["refunded"], delivered: ["refunded"] };
const LATE_PAYMENT = { cancelled: ["paid"] };

function returnPath(raw) {
  if (!raw) return DEFAULT_RETURN;
  if (!raw.startsWith("/") || raw.startsWith("//") || /[\\\s]/.test(raw)) throw new HttpError(400, "Dönüş adresi geçersiz.");
  return raw;
}

const withOrder = (path, ref) => `${path}${path.includes("?") ? "&" : "?"}order=${encodeURIComponent(ref)}`;

async function lastAttempt(env, orderId) {
  return env.DB.prepare("SELECT * FROM payments WHERE order_id = ? ORDER BY attempt DESC LIMIT 1").bind(orderId).first();
}

async function pay(request, env, _ctx, m) {
  await limit(env.DB, `pay:${await clientKey(request, env)}`, PAY_LIMIT, PAY_WINDOW_SECONDS);
  const active = activeProvider(env);
  if (!active) throw new HttpError(503, "Ödeme henüz kurulmadı.");
  const back = returnPath(text(await readJson(request), "return", { max: 200 }));
  await releaseExpired(env);
  const order = await env.DB.prepare("SELECT * FROM orders WHERE ref = ?").bind(m[1]).first();
  if (!order) throw new HttpError(404, "Sipariş bulunamadı.");
  if (order.status !== "pending") throw new HttpError(409, "Bu sipariş için ödeme alınamaz.");
  const last = await lastAttempt(env, order.id);
  if (last?.status === "open" && last.provider === active.provider.id) return json(200, { redirectUrl: last.redirect_url });
  const attempt = (last?.attempt ?? 0) + 1;
  if (attempt > MAX_ATTEMPTS) throw new HttpError(429, "Çok fazla ödeme denemesi. Lütfen işletmeyle iletişime geçin.");
  const origin = new URL(request.url).origin;
  const returnUrl = `${origin}${withOrder(back, order.ref)}`;
  const lines = (await env.DB.prepare("SELECT name, variant_label, qty, unit_minor, line_minor FROM order_lines WHERE order_id = ? ORDER BY id").bind(order.id).all())
    .results;
  const session = await active.provider.createSession(env, active.keys, {
    order: { ref: order.ref, number: order.id, amount: order.total_minor, currency: order.currency, name: order.name, email: order.email },
    lines,
    returnUrl,
    notifyUrl: `${origin}/api/payments/${active.provider.id}/webhook`,
    idempotencyKey: `${order.ref}:${attempt}`,
  });
  const at = nowIso();
  const saved = await env.DB.prepare(
    "INSERT INTO payments (order_id, provider, attempt, session_id, redirect_url, return_url, status, amount_minor, currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?) ON CONFLICT (order_id, attempt) DO NOTHING",
  )
    .bind(order.id, active.provider.id, attempt, session.sessionId, session.redirectUrl, returnUrl, order.total_minor, order.currency, at, at)
    .run();
  if (!Number(saved.meta?.changes ?? 0)) return json(200, { redirectUrl: (await lastAttempt(env, order.id)).redirect_url });
  return json(201, { redirectUrl: session.redirectUrl });
}

async function refundPayment(env, active, payment) {
  const { refundId } = await active.provider.refund(env, active.keys, {
    sessionId: payment.session_id,
    amount: payment.amount_minor,
    currency: payment.currency,
    idempotencyKey: `${payment.ref}:refund:${payment.attempt}`,
  });
  await env.DB.prepare("UPDATE payments SET status = 'refunded', refund_id = ?, updated_at = ? WHERE id = ?").bind(refundId, nowIso(), payment.id).run();
  return refundId;
}

async function note(env, orderId, status, source, detail = "") {
  await env.DB.prepare("INSERT INTO order_events (order_id, status, source, note, at) VALUES (?, ?, ?, ?, ?)").bind(orderId, status, source, detail, nowIso()).run();
}

async function takeAgain(env, orderId) {
  const held = (await env.DB.prepare("SELECT item_id, variant_id, held FROM order_lines WHERE order_id = ? AND held > 0").bind(orderId).all()).results.map(
    (l) => ({ item: l.item_id, variant: l.variant_id, qty: l.held, tracked: true }),
  );
  return (await takeStock(env, held)) ? held : null;
}

async function paid(env, active, payment, event) {
  if (event.amount !== payment.amount_minor || event.currency !== payment.currency || payment.amount_minor !== payment.total_minor) return "mismatch";
  if (payment.status === "paid" || payment.status === "refunded") return "already-paid";
  const markPaid = () =>
    env.DB.prepare("UPDATE payments SET status = 'paid', updated_at = ? WHERE id = ? AND status IN ('open', 'failed')").bind(nowIso(), payment.id).run();
  if (payment.order_status === "pending") {
    await moveOrder(env, payment.order_id, "paid", { source: "provider" });
    await markPaid();
    return "paid";
  }
  if (payment.order_status === "cancelled") {
    const taken = await takeAgain(env, payment.order_id);
    if (taken) {
      try {
        await moveOrder(env, payment.order_id, "paid", { source: "provider-late", allowed: LATE_PAYMENT });
      } catch (error) {
        await giveBack(env, taken);
        throw error;
      }
      await markPaid();
      return "paid-late";
    }
    const refundId = await refundPayment(env, active, payment);
    await note(env, payment.order_id, "cancelled", "late-refund", refundId);
    return "refunded-late";
  }
  const other = await env.DB.prepare("SELECT id FROM payments WHERE order_id = ? AND status = 'paid' AND id != ?").bind(payment.order_id, payment.id).first();
  if (!other) {
    await markPaid();
    return "paid";
  }
  const refundId = await refundPayment(env, active, payment);
  await note(env, payment.order_id, payment.order_status, "double-refund", refundId);
  return "refunded-double";
}

async function apply(env, active, event) {
  const payment = await env.DB.prepare(
    "SELECT p.*, o.status AS order_status, o.ref, o.total_minor FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.provider = ? AND p.session_id = ?",
  )
    .bind(active.provider.id, event.sessionId)
    .first();
  if (!payment) return "unknown-session";
  if (event.type === "failed") {
    await env.DB.prepare("UPDATE payments SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'open'").bind(nowIso(), payment.id).run();
    return "failed";
  }
  if (event.type === "refunded") {
    await env.DB.prepare("UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ? AND status = 'paid'").bind(nowIso(), payment.id).run();
    if (REFUNDABLE.includes(payment.order_status)) await moveOrder(env, payment.order_id, "refunded", { source: "provider", allowed: ADMIN_REFUND });
    return "refunded";
  }
  return paid(env, active, payment, event);
}

async function webhook(request, env, _ctx, m) {
  const active = activeProvider(env);
  if (!active || active.provider.id !== m[1]) throw new HttpError(404, "Bulunamadı.");
  const raw = await request.text();
  if (raw.length > WEBHOOK_LIMIT_BYTES) throw new HttpError(413, "Gönderilen veri çok büyük.");
  const event = await active.provider.verify(env, active.keys, request, raw);
  if (!event) throw new HttpError(401, "İmza geçersiz.");
  const seen = await env.DB.prepare("SELECT outcome FROM payment_events WHERE provider = ? AND event_id = ?").bind(active.provider.id, event.eventId).first();
  if (seen) return json(200, { ok: true, duplicate: true, outcome: seen.outcome });
  const outcome = await apply(env, active, event);
  await env.DB.prepare("INSERT INTO payment_events (provider, event_id, type, session_id, outcome, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (provider, event_id) DO NOTHING")
    .bind(active.provider.id, event.eventId, event.type, event.sessionId, outcome, nowIso())
    .run();
  return json(200, { ok: true, outcome });
}

async function payments(_request, env, _ctx, m) {
  const id = Number(m[1]);
  const order = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(id).first();
  if (!order) throw new HttpError(404, "Sipariş bulunamadı.");
  const rows = (await env.DB.prepare("SELECT * FROM payments WHERE order_id = ? ORDER BY attempt").bind(id).all()).results;
  const active = activeProvider(env);
  return json(200, {
    connected: Boolean(active),
    refundable: REFUNDABLE.includes(order.status) && rows.some((p) => p.status === "paid" && p.provider === active?.provider.id),
    payments: rows.map((p) => ({
      attempt: p.attempt,
      provider: p.provider,
      status: p.status,
      amount: p.amount_minor,
      currency: p.currency,
      refundId: p.refund_id,
      createdAt: p.created_at,
    })),
  });
}

async function refund(_request, env, _ctx, m) {
  const id = Number(m[1]);
  const order = await env.DB.prepare("SELECT id, ref, status, total_minor FROM orders WHERE id = ?").bind(id).first();
  if (!order) throw new HttpError(404, "Sipariş bulunamadı.");
  if (!REFUNDABLE.includes(order.status)) throw new HttpError(409, "Bu sipariş iade edilemez.");
  const payment = await env.DB.prepare("SELECT * FROM payments WHERE order_id = ? AND status = 'paid' ORDER BY attempt DESC LIMIT 1").bind(id).first();
  if (!payment) throw new HttpError(409, "Bu sipariş için alınmış bir ödeme yok.");
  const active = activeProvider(env);
  if (!active || active.provider.id !== payment.provider) throw new HttpError(503, "Ödeme sağlayıcısı bağlı değil.");
  let refundId;
  try {
    refundId = await refundPayment(env, active, { ...payment, ref: order.ref });
  } catch (error) {
    console.error("refund failed", error?.message ?? error);
    throw new HttpError(502, "İade ödeme sağlayıcısında yapılamadı. Biraz sonra tekrar deneyin.");
  }
  const moved = await moveOrder(env, id, "refunded", { source: "admin", note: refundId, allowed: ADMIN_REFUND });
  return json(200, { ok: true, refundId, ...moved });
}

async function purgeEvents(env, now = Date.now()) {
  const days = privacySettings(env).retentionDays.orders;
  await env.DB.prepare("DELETE FROM payment_events WHERE at < ?").bind(cutoffIso(days, now)).run();
}

export default {
  id: "payments",
  cron: (env) => purgeEvents(env),
  routes: [
    { method: "POST", path: /^\/api\/orders\/([A-Za-z0-9_-]{20,40})\/pay$/, handle: pay },
    { method: "POST", path: /^\/api\/payments\/([a-z][a-z0-9-]{1,30})\/webhook$/, handle: webhook },
    { method: "GET", path: /^\/api\/admin\/orders\/(\d{1,10})\/payments$/, admin: true, handle: payments },
    { method: "POST", path: /^\/api\/admin\/orders\/(\d{1,10})\/refund$/, admin: true, handle: refund },
  ],
};
