import { inStock } from "./catalog.js";
import { HttpError, clientKey, int, json, limit, readJson } from "./core.js";
import { releaseExpired } from "./order-flow.js";
import { deliveryFor, shopSettings } from "./shop-settings.js";

export const MAX_LINES = 50;
export const MAX_QTY = 99;
const CHECK_LIMIT = 120;
const CHECK_WINDOW_SECONDS = 600;
const BUYABLE = new Set(["ok", "price-changed", "reduced"]);

function linesOf(body) {
  if (!Array.isArray(body.lines)) throw new HttpError(400, "Sepet geçersiz.");
  if (body.lines.length > MAX_LINES) throw new HttpError(400, `Sepette en fazla ${MAX_LINES} satır olabilir.`);
  const merged = new Map();
  for (const raw of body.lines) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "Sepet satırı geçersiz.");
    const item = int(raw, "item", { min: 1 });
    if (!item) throw new HttpError(400, "Sepet satırı geçersiz.");
    const variant = int(raw, "variant", { min: 1 });
    const qty = int(raw, "qty", { min: 1, max: MAX_QTY }) ?? 1;
    const seen = int(raw, "price", { min: 0 });
    const key = `${item}:${variant ?? 0}`;
    const before = merged.get(key);
    if (before) before.qty = Math.min(MAX_QTY, before.qty + qty);
    else merged.set(key, { key, item, variant, qty, seen });
  }
  return [...merged.values()];
}

async function load(env, lines) {
  const ids = [...new Set(lines.map((l) => l.item))];
  if (!ids.length) return { items: new Map(), variants: new Map() };
  const marks = ids.map(() => "?").join(", ");
  const [items, variants] = await env.DB.batch([
    env.DB.prepare(`SELECT id, slug, name, price_minor, currency, image_key, stock, active FROM catalog_items WHERE id IN (${marks})`).bind(...ids),
    env.DB.prepare(`SELECT id, item_id, label, price_minor, stock, sku, active FROM catalog_variants WHERE item_id IN (${marks})`).bind(...ids),
  ]);
  const byItem = new Map();
  for (const v of variants.results) byItem.set(v.item_id, [...(byItem.get(v.item_id) ?? []), v]);
  return { items: new Map(items.results.map((i) => [i.id, i])), variants: byItem };
}

function priceLine(line, item, variants, currency) {
  const base = { key: line.key, item: line.item, variant: line.variant, qty: line.qty, name: item?.name ?? "", variantLabel: "", slug: item?.slug ?? null };
  if (!item || item.active !== 1) return { ...base, status: "unavailable" };
  const own = variants.get(item.id) ?? [];
  const variant = line.variant ? own.find((v) => v.id === line.variant) : null;
  if ((own.length > 0) !== Boolean(variant) || (variant && variant.active !== 1)) return { ...base, status: "unavailable" };
  const unit = variant?.price_minor ?? item.price_minor;
  const stock = variant ? variant.stock : item.stock;
  const shown = {
    ...base,
    tracked: stock !== null && stock !== undefined,
    sku: variant?.sku ?? "",
    variantLabel: variant?.label ?? "",
    image: item.image_key ? `/media/${item.image_key}` : null,
    unitPrice: unit,
    currency: item.currency,
  };
  if (unit === null || unit === undefined || (currency && item.currency !== currency)) return { ...shown, status: "unavailable" };
  if (!inStock(stock)) return { ...shown, status: "sold-out" };
  const qty = !shown.tracked ? line.qty : Math.min(line.qty, stock);
  const status = qty < line.qty ? "reduced" : line.seen !== null && line.seen !== undefined && line.seen !== unit ? "price-changed" : "ok";
  return { ...shown, qty, lineTotal: unit * qty, previousPrice: status === "price-changed" ? line.seen : undefined, status };
}

export async function priceBasket(env, body) {
  const lines = linesOf(body);
  const { items, variants } = await load(env, lines);
  let currency = null;
  const out = [];
  for (const line of lines) {
    const priced = priceLine(line, items.get(line.item), variants, currency);
    if (BUYABLE.has(priced.status)) currency ??= priced.currency;
    out.push(priced);
  }
  const buyable = out.filter((l) => BUYABLE.has(l.status));
  const subtotal = buyable.reduce((n, l) => n + l.lineTotal, 0);
  const settings = await shopSettings(env);
  const delivery = buyable.length ? deliveryFor(settings, subtotal) : 0;
  return {
    currency,
    lines: out,
    count: buyable.reduce((n, l) => n + l.qty, 0),
    subtotal,
    delivery,
    total: subtotal + (delivery ?? 0),
    shipping: { fee: settings.shippingFee, freeOver: settings.freeShippingOver },
    changed: out.some((l) => l.status !== "ok"),
    ready: buyable.length > 0,
  };
}

export const shownLine = ({ tracked, sku, ...line }) => line;

export async function checkBasket(env, body) {
  const priced = await priceBasket(env, body);
  return { ...priced, lines: priced.lines.map(shownLine) };
}

async function check(request, env) {
  await limit(env.DB, `basket:${await clientKey(request, env)}`, CHECK_LIMIT, CHECK_WINDOW_SECONDS);
  await releaseExpired(env);
  return json(200, await checkBasket(env, await readJson(request)), { "Cache-Control": "no-store" });
}

export default {
  id: "cart",
  routes: [{ method: "POST", path: /^\/api\/basket$/, handle: check }],
};
