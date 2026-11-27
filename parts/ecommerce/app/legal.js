import { priceBasket } from "./basket.js";
import { HttpError, clientKey, json, limit, randomKey, readJson, text } from "./core.js";
import { escapeHtml, legalSetup, needsAcceptance, renderDocument } from "./legal-texts.js";

const PREVIEW_LIMIT = 30;
const PREVIEW_WINDOW_SECONDS = 600;
const VIEW_LIMIT = 60;
const VIEW_WINDOW_SECONDS = 600;
const DOC_ID = "[a-z][a-z-]{1,30}";
const REF_PATTERN = "[A-Za-z0-9_-]{20,40}";

export function orderContext(basket, buyer, at) {
  return {
    buyer,
    currency: basket.currency,
    lines: basket.lines.map((l) => ({ name: l.name, variantLabel: l.variantLabel, qty: l.qty, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
    subtotal: basket.subtotal,
    delivery: basket.delivery ?? 0,
    total: basket.total ?? basket.subtotal,
    date: at,
  };
}

export function acceptedDocuments(env, accept, context) {
  const setup = legalSetup(env);
  if (!setup.supported) throw new HttpError(503, "Bu ülke için satış koşulları henüz hazır değil.");
  if (!setup.ready) throw new HttpError(503, "Satış koşulları için işletme bilgileri eksik.");
  if (!needsAcceptance(setup)) return [];
  if (!accept) throw new HttpError(400, "Satış koşullarını onaylamanız gerekiyor.");
  if (accept !== setup.version) throw new HttpError(409, "Satış koşulları güncellendi. Lütfen yeniden okuyup onaylayın.");
  return setup.documents.filter((d) => d.accept).map((d) => renderDocument(setup, d.id, context));
}

function overview(_request, env) {
  const setup = legalSetup(env);
  return json(200, {
    market: setup.market,
    supported: setup.supported,
    ready: setup.ready,
    missing: setup.missing,
    version: setup.version,
    documents: setup.documents.map(({ id, title, perOrder, accept }) => ({ id, title, perOrder, accept })),
  });
}

function one(_request, env, _ctx, m) {
  const doc = renderDocument(legalSetup(env), m[1]);
  if (!doc) throw new HttpError(404, "Bulunamadı.");
  return json(200, doc, { "Cache-Control": "public, max-age=300" });
}

const BUYER_FIELDS = ["name", "email", "phone", "line1", "line2", "city", "region", "postcode", "country"];

async function preview(request, env) {
  await limit(env.DB, `legal-preview:${await clientKey(request, env)}`, PREVIEW_LIMIT, PREVIEW_WINDOW_SECONDS);
  const setup = legalSetup(env);
  if (!setup.ready) throw new HttpError(503, "Satış koşulları için işletme bilgileri eksik.");
  const body = await readJson(request);
  const f = Object.fromEntries(BUYER_FIELDS.map((k) => [k, text(body, k, { max: 200 })]));
  const buyer = {
    name: f.name,
    email: f.email,
    phone: f.phone,
    address: { line1: f.line1, line2: f.line2, city: f.city, region: f.region, postcode: f.postcode, country: f.country.toUpperCase() || setup.country },
  };
  const basket = await priceBasket(env, { lines: body.lines });
  const context = orderContext(basket, buyer, new Date().toISOString());
  return json(200, {
    version: setup.version,
    documents: setup.documents.filter((d) => d.perOrder).map((d) => renderDocument(setup, d.id, context)),
  });
}

function page(doc) {
  const nonce = randomKey(16);
  const lang = /lang="([a-zA-Z-]{2,10})"/.exec(doc.html)?.[1] ?? "tr";
  return new Response(
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(doc.title)}</title><style nonce="${nonce}">body{margin:0;padding:24px 16px;font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111;background:#fff}article{max-width:720px;margin:0 auto}h1{font-size:1.6rem}h2{font-size:1.1rem;margin-top:1.6em}.stamp{max-width:720px;margin:2em auto 0;color:#555;font-size:.9rem}@media print{body{padding:0}}</style></head><body>${doc.html}<p class="stamp">${escapeHtml(doc.version)} · ${escapeHtml(doc.accepted_at)}</p></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        "X-Robots-Tag": "noindex",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}

async function orderDocument(request, env, _ctx, m) {
  await limit(env.DB, `order-view:${await clientKey(request, env)}`, VIEW_LIMIT, VIEW_WINDOW_SECONDS);
  const doc = await env.DB.prepare(
    "SELECT d.title, d.version, d.html, d.accepted_at FROM order_documents d JOIN orders o ON o.id = d.order_id WHERE o.ref = ? AND d.doc = ?",
  )
    .bind(m[1], m[2])
    .first();
  if (!doc) throw new HttpError(404, "Bulunamadı.");
  return page(doc);
}

export default {
  id: "legal",
  routes: [
    { method: "GET", path: /^\/api\/legal$/, handle: overview },
    { method: "GET", path: new RegExp(`^/api/legal/(${DOC_ID})$`), handle: one },
    { method: "POST", path: /^\/api\/legal\/preview$/, handle: preview },
    { method: "GET", path: new RegExp(`^/api/orders/(${REF_PATTERN})/documents/(${DOC_ID})$`), handle: orderDocument },
  ],
};
