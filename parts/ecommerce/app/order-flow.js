import { HttpError, nowIso } from "./core.js";

export const HOLD_MINUTES = 30;
const RELEASE_BATCH = 50;

export const STATUSES = ["pending", "paid", "shipped", "delivered", "cancelled", "refunded"];
export const NEXT = {
  pending: ["paid", "cancelled"],
  paid: ["shipped", "refunded"],
  shipped: ["delivered", "refunded"],
  delivered: ["refunded"],
  cancelled: [],
  refunded: [],
};

const stockTable = (variant) => (variant ? "catalog_variants" : "catalog_items");

function giveBackSteps(env, lines) {
  return lines.map((l) =>
    env.DB.prepare(`UPDATE ${stockTable(l.variant)} SET stock = stock + ? WHERE id = ? AND stock IS NOT NULL`).bind(l.qty, l.variant ?? l.item),
  );
}

export async function takeStock(env, lines) {
  const held = lines.filter((l) => l.tracked);
  if (!held.length) return true;
  const results = await env.DB.batch(
    held.map((l) => env.DB.prepare(`UPDATE ${stockTable(l.variant)} SET stock = stock - ? WHERE id = ? AND stock >= ?`).bind(l.qty, l.variant ?? l.item, l.qty)),
  );
  const taken = held.filter((_, i) => Number(results[i]?.meta?.changes ?? 0) > 0);
  if (taken.length === held.length) return true;
  if (taken.length) await env.DB.batch(giveBackSteps(env, taken));
  return false;
}

export async function giveBack(env, lines) {
  const held = lines.filter((l) => l.tracked);
  if (held.length) await env.DB.batch(giveBackSteps(env, held));
}

export async function moveOrder(env, id, to, { source, note = "", allowed = NEXT, tracking = null } = {}) {
  const order = await env.DB.prepare("SELECT id, status FROM orders WHERE id = ?").bind(id).first();
  if (!order) throw new HttpError(404, "Sipariş bulunamadı.");
  if (!(allowed[order.status] ?? []).includes(to)) throw new HttpError(409, "Bu durum değişikliği yapılamaz.");
  const from = order.status;
  const held =
    from === "pending" && to === "cancelled"
      ? (await env.DB.prepare("SELECT item_id, variant_id, held FROM order_lines WHERE order_id = ? AND held > 0").bind(id).all()).results
      : [];
  const at = nowIso();
  const stillFrom = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = ?)";
  const results = await env.DB.batch([
    env.DB.prepare(`INSERT INTO order_events (order_id, status, source, note, at) SELECT ?, ?, ?, ?, ? WHERE ${stillFrom}`).bind(id, to, source, note, at, id, from),
    ...held.map((l) =>
      env.DB.prepare(`UPDATE ${stockTable(l.variant_id)} SET stock = stock + ? WHERE id = ? AND stock IS NOT NULL AND ${stillFrom}`).bind(
        l.held,
        l.variant_id ?? l.item_id,
        id,
        from,
      ),
    ),
    env.DB.prepare("UPDATE orders SET status = ?, hold_until = NULL, tracking_url = COALESCE(?, tracking_url), updated_at = ? WHERE id = ? AND status = ?").bind(
      to,
      tracking,
      at,
      id,
      from,
    ),
  ]);
  if (!Number(results.at(-1)?.meta?.changes ?? 0)) throw new HttpError(409, "Sipariş bu arada değişti. Sayfayı yenileyin.");
  return { id, from, status: to };
}

export async function releaseExpired(env, now = Date.now()) {
  const due = await env.DB.prepare("SELECT id FROM orders WHERE status = 'pending' AND hold_until < ? ORDER BY id LIMIT ?")
    .bind(new Date(now).toISOString(), RELEASE_BATCH)
    .all();
  let released = 0;
  for (const { id } of due.results) {
    try {
      await moveOrder(env, id, "cancelled", { source: "expiry" });
      released++;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
    }
  }
  return released;
}
