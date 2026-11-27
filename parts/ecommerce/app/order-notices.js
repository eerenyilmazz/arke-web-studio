import { HttpError, cutoffIso, json, nowIso, privacySettings } from "./core.js";
import { activeMailer } from "./mail-providers.js";
import { renderNotice } from "./order-mail.js";

const MAX_TRIES = 5;
const RETRY_MINUTES = [2, 15, 60, 360, 720];
const MAX_AGE_HOURS = 48;
const EVENT_PAGE = 100;
const EVENT_PAGES = 5;
const SEND_BATCH = 20;
const ERROR_MAX = 200;

const later = (minutes, now = Date.now()) => new Date(now + minutes * 60_000).toISOString();
const oldest = (now = Date.now()) => new Date(now - MAX_AGE_HOURS * 3_600_000).toISOString();

function noticesFor(event, withBusiness) {
  const o = event.order_id;
  if (event.source === "late-refund" || event.source === "double-refund") return [[event.source, "buyer", `${o}:${event.source}:${event.id}`]];
  if (event.status === "paid")
    return [["confirmed", "buyer", `${o}:confirmed:buyer`], ...(withBusiness ? [["new-order", "business", `${o}:new-order:business`]] : [])];
  if (event.status === "shipped") return [["shipped", "buyer", `${o}:shipped:buyer`]];
  if (event.status === "cancelled" && event.source === "admin") return [["cancelled", "buyer", `${o}:cancelled:buyer`]];
  if (event.status === "refunded") return [["refunded", "buyer", `${o}:refunded:buyer`]];
  return [];
}

async function collect(env, active) {
  for (let page = 0; page < EVENT_PAGES; page++) {
    const cursor = Number((await env.DB.prepare("SELECT event_id FROM notice_cursor WHERE id = 1").first())?.event_id ?? 0);
    const events = (
      await env.DB.prepare("SELECT id, order_id, status, source, at FROM order_events WHERE id > ? ORDER BY id LIMIT ?").bind(cursor, EVENT_PAGE).all()
    ).results;
    if (!events.length) return;
    const since = oldest();
    const at = nowIso();
    const steps = events
      .filter((e) => e.at >= since)
      .flatMap((e) => noticesFor(e, Boolean(active.notify)).map(([kind, recipient, key]) => ({ order: e.order_id, kind, recipient, key })))
      .map((n) =>
        env.DB.prepare(
          "INSERT INTO order_notices (order_id, key, kind, recipient, status, next_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?) ON CONFLICT (key) DO NOTHING",
        ).bind(n.order, n.key, n.kind, n.recipient, at, at, at),
      );
    const last = events.at(-1).id;
    steps.push(
      env.DB.prepare("INSERT INTO notice_cursor (id, event_id) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET event_id = MAX(event_id, excluded.event_id)").bind(last),
    );
    await env.DB.batch(steps);
    if (events.length < EVENT_PAGE) return;
  }
}

async function finish(env, id, status, fields = {}) {
  await env.DB.prepare("UPDATE order_notices SET status = ?, message_id = COALESCE(?, message_id), error = ?, updated_at = ? WHERE id = ?")
    .bind(status, fields.messageId ?? null, fields.error ?? "", nowIso(), id)
    .run();
}

function linksFor(order, returnUrl, documents) {
  let origin = "";
  try {
    origin = returnUrl ? new URL(returnUrl).origin : "";
  } catch {
    origin = "";
  }
  return {
    order: returnUrl || "",
    admin: origin ? `${origin}/admin` : "",
    tracking: order.tracking_url || "",
    documents: origin ? documents.map((d) => ({ label: d.title, href: `${origin}/api/orders/${order.ref}/documents/${d.doc}` })) : [],
  };
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

async function documentsOf(env, orderId) {
  try {
    return (await env.DB.prepare("SELECT doc, title FROM order_documents WHERE order_id = ? ORDER BY id").bind(orderId).all()).results;
  } catch {
    return [];
  }
}

async function deliver(env, active, notice) {
  const now = Date.now();
  const claimed = await env.DB.prepare(
    "UPDATE order_notices SET attempts = attempts + 1, next_at = ?, updated_at = ? WHERE id = ? AND status = 'queued' AND next_at <= ?",
  )
    .bind(later(RETRY_MINUTES[Math.min(notice.attempts, RETRY_MINUTES.length - 1)], now), nowIso(), notice.id, new Date(now).toISOString())
    .run();
  if (!Number(claimed.meta?.changes ?? 0)) return;
  if (notice.created_at < oldest(now)) return finish(env, notice.id, "expired");
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(notice.order_id).first();
  const to = notice.recipient === "business" ? active.notify?.email : order?.email;
  if (!order || !to) return finish(env, notice.id, "skipped");
  const lines = (await env.DB.prepare("SELECT name, variant_label, qty, line_minor FROM order_lines WHERE order_id = ? ORDER BY id").bind(order.id).all()).results;
  const payment = await env.DB.prepare("SELECT return_url FROM payments WHERE order_id = ? AND return_url != '' ORDER BY attempt DESC LIMIT 1")
    .bind(order.id)
    .first();
  const message = renderNotice({
    kind: notice.kind,
    recipient: notice.recipient,
    order: { ...order, address: safeParse(order.address), invoice: safeParse(order.invoice ?? "{}") },
    lines,
    links: linksFor(order, payment?.return_url, await documentsOf(env, order.id)),
    shopName: active.from.name,
    env,
  });
  const replyTo = notice.recipient === "business" ? order.email : active.replyTo?.email;
  try {
    const sent = await active.mailer.send(env, active.keys, {
      from: active.from.header,
      to,
      ...(replyTo ? { replyTo } : {}),
      ...message,
      idempotencyKey: notice.key,
    });
    await finish(env, notice.id, "sent", { messageId: String(sent?.messageId ?? "") });
  } catch (error) {
    const detail = String(error?.message ?? error).slice(0, ERROR_MAX);
    console.error("order notice failed", notice.kind, detail);
    if (notice.attempts + 1 >= MAX_TRIES) await finish(env, notice.id, "failed", { error: detail });
    else await env.DB.prepare("UPDATE order_notices SET error = ? WHERE id = ?").bind(detail, notice.id).run();
  }
}

export async function flushNotices(env) {
  const active = activeMailer(env);
  if (!active) return;
  await collect(env, active);
  const due = (
    await env.DB.prepare("SELECT * FROM order_notices WHERE status = 'queued' AND next_at <= ? ORDER BY id LIMIT ?").bind(nowIso(), SEND_BATCH).all()
  ).results;
  for (const notice of due) await deliver(env, active, notice);
}

async function purgeNotices(env, now = Date.now()) {
  const days = privacySettings(env).retentionDays.orders;
  await env.DB.prepare("DELETE FROM order_notices WHERE created_at < ? OR order_id NOT IN (SELECT id FROM orders)").bind(cutoffIso(days, now)).run();
}

async function list(_request, env, _ctx, m) {
  const id = Number(m[1]);
  const order = await env.DB.prepare("SELECT id FROM orders WHERE id = ?").bind(id).first();
  if (!order) throw new HttpError(404, "Sipariş bulunamadı.");
  await flushNotices(env);
  const rows = (
    await env.DB.prepare("SELECT kind, recipient, status, attempts, error, created_at, updated_at FROM order_notices WHERE order_id = ? ORDER BY id").bind(id).all()
  ).results;
  return json(200, {
    connected: Boolean(activeMailer(env)),
    notices: rows.map((n) => ({
      kind: n.kind,
      recipient: n.recipient,
      status: n.status,
      attempts: n.attempts,
      error: n.status === "failed" ? n.error : "",
      at: n.updated_at,
    })),
  });
}

export default {
  id: "order-notices",
  settle: (env) => flushNotices(env),
  cron: async (env) => {
    await flushNotices(env);
    await purgeNotices(env);
  },
  routes: [{ method: "GET", path: /^\/api\/admin\/orders\/(\d{1,10})\/notices$/, admin: true, handle: list }],
};
