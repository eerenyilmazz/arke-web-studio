import { HttpError, json, nowIso, readJson } from "./core.js";

const MAX_MINOR = 100_000_000;
const SHIP_TO = new Set(["domestic", "international"]);

const minor = (v) => (Number.isInteger(v) && v >= 0 && v <= MAX_MINOR ? v : null);

function parse(raw) {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const localeCountry = (env) => (typeof env.ARKE_LOCALE === "string" ? env.ARKE_LOCALE.split("-")[1]?.toUpperCase() : "") || "";

function fromSeller(env) {
  const s = parse(env.ARKE_SELLER);
  return {
    country: (typeof s.country === "string" && s.country.toUpperCase()) || localeCountry(env),
    currency: typeof s.currency === "string" && /^[A-Z]{3}$/.test(s.currency) ? s.currency : null,
    shipTo: SHIP_TO.has(s.shipTo) ? s.shipTo : null,
    shippingFee: minor(s.shippingFee),
    freeShippingOver: minor(s.freeShippingOver),
    corporateInvoice: s.corporateInvoice === true,
    deliveryDays: Number.isInteger(s.deliveryDays) ? s.deliveryDays : null,
    returnDays: Number.isInteger(s.returnDays) ? s.returnDays : null,
  };
}

async function saved(env) {
  try {
    const row = await env.DB.prepare("SELECT value FROM shop_settings WHERE id = 1").first();
    return row ? parse(row.value) : {};
  } catch {
    return {};
  }
}

export async function shopSettings(env) {
  const base = fromSeller(env);
  const own = await saved(env);
  return {
    ...base,
    ...("shippingFee" in own ? { shippingFee: minor(own.shippingFee) } : {}),
    ...("freeShippingOver" in own ? { freeShippingOver: minor(own.freeShippingOver) } : {}),
    ...("corporateInvoice" in own ? { corporateInvoice: own.corporateInvoice === true } : {}),
  };
}

export function deliveryFor(settings, subtotal) {
  if (settings.shippingFee === null) return null;
  if (settings.freeShippingOver !== null && subtotal >= settings.freeShippingOver) return 0;
  return settings.shippingFee;
}

export const shipsTo = (settings, country) => settings.shipTo !== "domestic" || !settings.country || country === settings.country;

const shown = (s) => ({
  country: s.country,
  currency: s.currency,
  shipTo: s.shipTo,
  shippingFee: s.shippingFee,
  freeShippingOver: s.freeShippingOver,
  corporateInvoice: s.corporateInvoice,
  deliveryDays: s.deliveryDays,
  returnDays: s.returnDays,
});

async function publicSettings(_request, env) {
  return json(200, shown(await shopSettings(env)), { "Cache-Control": "public, max-age=60" });
}

async function adminSettings(_request, env) {
  return json(200, shown(await shopSettings(env)));
}

function amount(body, key) {
  const v = body[key];
  if (v === null || v === undefined || v === "") return null;
  const n = minor(v);
  if (n === null) throw new HttpError(400, "Tutar geçersiz.");
  return n;
}

async function saveSettings(request, env) {
  const body = await readJson(request);
  const shippingFee = amount(body, "shippingFee");
  if (shippingFee === null) throw new HttpError(400, "Kargo ücretini yazın; kargo ücretsizse 0 yazın.");
  const freeShippingOver = shippingFee === 0 ? null : amount(body, "freeShippingOver");
  const value = { shippingFee, freeShippingOver, corporateInvoice: body.corporateInvoice === true };
  await env.DB.prepare("INSERT INTO shop_settings (id, value, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(JSON.stringify(value), nowIso())
    .run();
  return json(200, shown(await shopSettings(env)));
}

export default {
  id: "shop",
  routes: [
    { method: "GET", path: /^\/api\/shop$/, handle: publicSettings },
    { method: "GET", path: /^\/api\/admin\/shop-settings$/, admin: true, handle: adminSettings },
    { method: "PUT", path: /^\/api\/admin\/shop-settings$/, admin: true, handle: saveSettings },
  ],
};
