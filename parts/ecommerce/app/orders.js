import { priceBasket, shownLine } from "./basket.js";
import { HttpError, clientKey, cutoffIso, int, json, limit, nowIso, randomKey, readJson, text } from "./core.js";
import { acceptedDocuments, orderContext } from "./legal.js";
import { HOLD_MINUTES, STATUSES, giveBack, moveOrder, releaseExpired, takeStock } from "./order-flow.js";
import { shipsTo, shopSettings } from "./shop-settings.js";

const CHECKOUT_LIMIT = 10;
const CHECKOUT_WINDOW_SECONDS = 3600;
const VIEW_LIMIT = 60;
const VIEW_WINDOW_SECONDS = 600;
const PAGE_SIZE = 50;
const REF_PATTERN = "[A-Za-z0-9_-]{20,40}";
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[\d\s().-]{6,30}$/;
const COUNTRY = /^[A-Z]{2}$/;
const TAX_NUMBER = /^[A-Za-z0-9 .-]{5,20}$/;
const ADMIN_MOVES = { pending: ["cancelled"], paid: ["shipped"], shipped: ["delivered"] };

const localeCountry = (env) => (typeof env.ARKE_LOCALE === "string" ? env.ARKE_LOCALE.split("-")[1]?.toUpperCase() : null) || "TR";

function buyerOf(body, env) {
  const email = text(body, "email", { max: 160, required: true }).toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, "E-posta adresi geçersiz.");
  const phone = text(body, "phone", { max: 30, required: true });
  if (!PHONE.test(phone)) throw new HttpError(400, "Telefon numarası geçersiz.");
  const country = text(body, "country", { max: 2 }).toUpperCase() || localeCountry(env);
  if (!COUNTRY.test(country)) throw new HttpError(400, "Ülke geçersiz.");
  return {
    name: text(body, "name", { max: 120, required: true }),
    email,
    phone,
    address: {
      line1: text(body, "line1", { max: 200, required: true }),
      line2: text(body, "line2", { max: 200 }),
      city: text(body, "city", { max: 80, required: true }),
      region: text(body, "region", { max: 80 }),
      postcode: text(body, "postcode", { max: 20 }),
      country,
    },
    note: text(body, "note", { max: 1000 }),
  };
}

function invoiceOf(body, settings) {
  if (!settings.corporateInvoice) return {};
  const company = text(body, "invoiceCompany", { max: 160 });
  const taxOffice = text(body, "invoiceTaxOffice", { max: 80 });
  const taxNumber = text(body, "invoiceTaxNumber", { max: 20 });
  if (!company && !taxOffice && !taxNumber) return {};
  if (!company || !taxNumber) throw new HttpError(400, "Şirket adına fatura için unvan ve vergi numarası gerekli.");
  if (!TAX_NUMBER.test(taxNumber)) throw new HttpError(400, "Vergi numarası geçersiz.");
  return { company, taxOffice, taxNumber };
}

const conflict = (basket) =>
  json(409, { error: "Sepetiniz değişti. Lütfen kontrol edip tekrar deneyin.", basket: { ...basket, lines: basket.lines.map(shownLine) } });

async function checkout(request, env) {
  const body = await readJson(request);
  if (text(body, "website", { max: 200 })) return json(200, { ok: true });
  await limit(env.DB, `checkout:${await clientKey(request, env)}`, CHECKOUT_LIMIT, CHECKOUT_WINDOW_SECONDS);
  const buyer = buyerOf(body, env);
  const settings = await shopSettings(env);
  const invoice = invoiceOf(body, settings);
  await releaseExpired(env);
  const basket = await priceBasket(env, { lines: body.lines });
  if (basket.ready && basket.delivery === null) throw new HttpError(503, "Kargo ücreti henüz ayarlanmadı.");
  const seenDelivery = int(body, "delivery", { min: 0 });
  if (!basket.ready || basket.changed || (seenDelivery !== null && seenDelivery !== undefined && seenDelivery !== basket.delivery)) return conflict(basket);
  const at = nowIso();
  const documents = acceptedDocuments(env, text(body, "accept", { max: 80 }), orderContext(basket, buyer, at));
  if (!shipsTo(settings, buyer.address.country)) throw new HttpError(400, "Bu mağaza yurt dışına gönderim yapmıyor.");
  if (!(await takeStock(env, basket.lines))) return conflict(await priceBasket(env, { lines: body.lines }));
  const ref = randomKey(18);
  const holdUntil = new Date(Date.now() + HOLD_MINUTES * 60_000).toISOString();
  const orderId = "(SELECT id FROM orders WHERE ref = ?)";
  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO orders (ref, status, currency, subtotal_minor, delivery_minor, total_minor, name, email, phone, address, invoice, note, hold_until, created_at, updated_at) VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(
        ref,
        basket.currency,
        basket.subtotal,
        basket.delivery,
        basket.total,
        buyer.name,
        buyer.email,
        buyer.phone,
        JSON.stringify(buyer.address),
        JSON.stringify(invoice),
        buyer.note,
        holdUntil,
        at,
        at,
      ),
      ...basket.lines.map((l) =>
        env.DB.prepare(
          `INSERT INTO order_lines (order_id, item_id, variant_id, name, variant_label, sku, unit_minor, qty, held, line_minor) VALUES (${orderId}, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(ref, l.item, l.variant ?? null, l.name, l.variantLabel, l.sku, l.unitPrice, l.qty, l.tracked ? l.qty : 0, l.lineTotal),
      ),
      env.DB.prepare(`INSERT INTO order_events (order_id, status, source, note, at) VALUES (${orderId}, 'pending', 'checkout', '', ?)`).bind(ref, at),
      ...documents.map((d) =>
        env.DB.prepare(`INSERT INTO order_documents (order_id, doc, title, version, html, accepted_at) VALUES (${orderId}, ?, ?, ?, ?, ?)`).bind(
          ref,
          d.id,
          d.title,
          d.version,
          d.html,
          at,
        ),
      ),
    ]);
  } catch (error) {
    await giveBack(env, basket.lines);
    throw error;
  }
  const row = await env.DB.prepare("SELECT id FROM orders WHERE ref = ?").bind(ref).first();
  return json(201, { ref, number: row.id, status: "pending", currency: basket.currency, subtotal: basket.subtotal, delivery: basket.delivery, total: basket.total, holdUntil });
}

async function linesFor(env, id) {
  return (await env.DB.prepare("SELECT * FROM order_lines WHERE order_id = ? ORDER BY id").bind(id).all()).results;
}

async function view(request, env, _ctx, m) {
  await limit(env.DB, `order-view:${await clientKey(request, env)}`, VIEW_LIMIT, VIEW_WINDOW_SECONDS);
  await releaseExpired(env);
  const order = await env.DB.prepare("SELECT * FROM orders WHERE ref = ?").bind(m[1]).first();
  if (!order) throw new HttpError(404, "Sipariş bulunamadı.");
  return json(200, {
    ref: order.ref,
    number: order.id,
    status: order.status,
    currency: order.currency,
    subtotal: order.subtotal_minor,
    delivery: order.delivery_minor,
    total: order.total_minor,
    holdUntil: order.hold_until,
    createdAt: order.created_at,
    lines: (await linesFor(env, order.id)).map((l) => ({ name: l.name, variantLabel: l.variant_label, qty: l.qty, unitPrice: l.unit_minor, lineTotal: l.line_minor })),
  });
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

const listed = (o) => ({
  id: o.id,
  status: o.status,
  currency: o.currency,
  total: o.total_minor,
  name: o.name,
  email: o.email,
  count: Number(o.count ?? 0),
  holdUntil: o.hold_until,
  createdAt: o.created_at,
});

async function list(request, env) {
  await releaseExpired(env);
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const before = int({ b: url.searchParams.get("before") }, "b", { min: 1 });
  const where = [];
  const args = [];
  if (status && STATUSES.includes(status)) {
    where.push("o.status = ?");
    args.push(status);
  }
  if (before) {
    where.push("o.id < ?");
    args.push(before);
  }
  const rows = await env.DB.prepare(
    `SELECT o.*, (SELECT SUM(qty) FROM order_lines WHERE order_id = o.id) AS count FROM orders o${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY o.id DESC LIMIT ${PAGE_SIZE}`,
  )
    .bind(...args)
    .all();
  const toShip = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'").first();
  return json(200, { toShip: Number(toShip?.n ?? 0), orders: rows.results.map(listed) });
}

async function detail(_request, env, _ctx, m) {
  const id = Number(m[1]);
  const order = await env.DB.prepare("SELECT o.*, (SELECT SUM(qty) FROM order_lines WHERE order_id = o.id) AS count FROM orders o WHERE o.id = ?")
    .bind(id)
    .first();
  if (!order) throw new HttpError(404, "Sipariş bulunamadı.");
  const events = await env.DB.prepare("SELECT status, source, note, at FROM order_events WHERE order_id = ? ORDER BY id").bind(id).all();
  const documents = await env.DB.prepare("SELECT doc, title, version, accepted_at FROM order_documents WHERE order_id = ? ORDER BY id").bind(id).all();
  return json(200, {
    ...listed(order),
    ref: order.ref,
    subtotal: order.subtotal_minor,
    delivery: order.delivery_minor,
    phone: order.phone,
    address: safeParse(order.address),
    invoice: safeParse(order.invoice ?? "{}"),
    note: order.note,
    tracking: order.tracking_url ?? "",
    lines: (await linesFor(env, id)).map((l) => ({
      item: l.item_id,
      variant: l.variant_id,
      name: l.name,
      variantLabel: l.variant_label,
      sku: l.sku,
      qty: l.qty,
      unitPrice: l.unit_minor,
      lineTotal: l.line_minor,
    })),
    events: events.results,
    documents: documents.results.map((d) => ({ id: d.doc, title: d.title, version: d.version, acceptedAt: d.accepted_at })),
    next: ADMIN_MOVES[order.status] ?? [],
  });
}

function trackingUrl(raw) {
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "Kargo takip bağlantısı geçersiz.");
  }
  if (url.protocol !== "https:" || url.username || url.password) throw new HttpError(400, "Kargo takip bağlantısı geçersiz.");
  return url.href;
}

async function setStatus(request, env, _ctx, m) {
  const body = await readJson(request);
  const to = text(body, "status", { max: 12, required: true });
  if (!STATUSES.includes(to)) throw new HttpError(400, "Durum geçersiz.");
  const tracking = to === "shipped" ? trackingUrl(text(body, "tracking", { max: 500 })) : null;
  const moved = await moveOrder(env, Number(m[1]), to, { source: "admin", note: text(body, "note", { max: 500 }), allowed: ADMIN_MOVES, tracking });
  return json(200, { ok: true, ...moved });
}

const DIGITS = "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '(', ''), ')', ''), '+', '')";

const personal = {
  async find(env, q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    const digits = q.replace(/\D/g, "");
    const rows = await env.DB.prepare(
      `SELECT * FROM orders WHERE email != '' AND (lower(email) LIKE ? OR lower(name) LIKE ?${digits.length >= 6 ? ` OR ${DIGITS} LIKE ?` : ""}) ORDER BY id DESC LIMIT 200`,
    )
      .bind(like, like, ...(digits.length >= 6 ? [`%${digits}%`] : []))
      .all();
    return Promise.all(
      rows.results.map(async (o) => ({
        id: o.id,
        name: o.name,
        contact: [o.email, o.phone].filter(Boolean).join(" · "),
        summary: `#${o.id} · ${o.status} · ${(o.total_minor / 100).toFixed(2)} ${o.currency}`,
        created_at: o.created_at,
        address: safeParse(o.address),
        note: o.note,
        lines: (await linesFor(env, o.id)).map((l) => ({ name: l.name, variantLabel: l.variant_label, qty: l.qty, lineTotal: l.line_minor })),
      })),
    );
  },
  async erase(env, ids) {
    let n = 0;
    for (const id of ids) {
      await env.DB.prepare("DELETE FROM order_documents WHERE order_id = ? AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND email != '')").bind(id, id).run();
      n += Number(
        (
          await env.DB.prepare("UPDATE orders SET name = '', email = '', phone = '', address = '{}', invoice = '{}', note = '', updated_at = ? WHERE id = ? AND email != ''")
            .bind(nowIso(), id)
            .run()
        ).meta?.changes ?? 0,
      );
    }
    return n;
  },
  async purge(env, settings, now) {
    const old = cutoffIso(settings.retentionDays.orders, now);
    const done = "SELECT id FROM orders WHERE created_at < ? AND status != 'pending'";
    const results = await env.DB.batch([
      env.DB.prepare(`DELETE FROM order_lines WHERE order_id IN (${done})`).bind(old),
      env.DB.prepare(`DELETE FROM order_events WHERE order_id IN (${done})`).bind(old),
      env.DB.prepare(`DELETE FROM order_documents WHERE order_id IN (${done})`).bind(old),
      env.DB.prepare("DELETE FROM orders WHERE created_at < ? AND status != 'pending'").bind(old),
    ]);
    return Number(results.at(-1)?.meta?.changes ?? 0);
  },
};

export default {
  id: "orders",
  personal,
  cron: (env) => releaseExpired(env),
  routes: [
    { method: "POST", path: /^\/api\/checkout$/, handle: checkout },
    { method: "GET", path: new RegExp(`^/api/orders/(${REF_PATTERN})$`), handle: view },
    { method: "GET", path: /^\/api\/admin\/orders$/, admin: true, handle: list },
    { method: "GET", path: /^\/api\/admin\/orders\/(\d{1,10})$/, admin: true, handle: detail },
    { method: "PUT", path: /^\/api\/admin\/orders\/(\d{1,10})$/, admin: true, handle: setStatus },
  ],
};
