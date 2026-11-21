import { HttpError, int, json, nowIso, randomKey, readJson, text } from "./core.js";

const CURRENCIES = new Set(["TRY", "EUR", "USD", "GBP"]);
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
const IMAGE_LIMIT_BYTES = 5 * 1024 * 1024;
const MEDIA_KEY = /^[A-Za-z0-9_-]{8,40}\.(jpg|png|webp|avif)$/;
const PUBLIC_CACHE = "public, max-age=60";
const MAX_IMAGES = 12;
const MAX_VARIANTS = 100;
const MAX_OPTIONS = 3;
const MAX_AMOUNT = 1_000_000_000;

export const inStock = (stock) => stock === null || stock === undefined || stock > 0;

function slugOf(name) {
  return name
    .toLocaleLowerCase("tr")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
    .replace(/-$/, "");
}

function parseOptions(raw) {
  try {
    const o = JSON.parse(raw ?? "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
}

function variantView(v, item, admin) {
  if (admin)
    return { id: v.id, label: v.label, options: parseOptions(v.options), price: v.price_minor, stock: v.stock, sku: v.sku, active: v.active === 1, position: v.position };
  return { id: v.id, label: v.label, options: parseOptions(v.options), price: v.price_minor ?? item.price_minor, available: inStock(v.stock) };
}

export function itemAvailable(item, variants) {
  if (item.active !== 1) return false;
  const live = variants.filter((v) => v.active === 1);
  return variants.length > 0 ? live.some((v) => inStock(v.stock)) : inStock(item.stock);
}

function itemView(row, extras = { images: [], variants: [] }, { admin = false } = {}) {
  const cover = row.image_key ? [{ key: row.image_key, alt: "" }] : [];
  const gallery = [...cover, ...extras.images.filter((img) => img.image_key !== row.image_key).map((img) => ({ key: img.image_key, alt: img.alt }))];
  const view = {
    id: row.id,
    slug: row.slug ?? null,
    name: row.name,
    description: row.description,
    price: row.price_minor,
    currency: row.currency,
    image: gallery[0] ? `/media/${gallery[0].key}` : null,
    images: gallery.map((g) => ({ url: `/media/${g.key}`, alt: g.alt })),
    category: row.category_slug ?? null,
    duration: row.duration_min,
    available: itemAvailable(row, extras.variants),
    variants: extras.variants.filter((v) => admin || v.active === 1).map((v) => variantView(v, row, admin)),
  };
  if (!admin) return view;
  return {
    ...view,
    categoryId: row.category_id,
    active: row.active === 1,
    position: row.position,
    imageKey: row.image_key,
    stock: row.stock,
    gallery: extras.images.map((img) => ({ imageKey: img.image_key, alt: img.alt, url: `/media/${img.image_key}` })),
  };
}

const ITEMS_SQL = `SELECT i.*, c.slug AS category_slug FROM catalog_items i LEFT JOIN catalog_categories c ON c.id = i.category_id`;

function groupBy(rows) {
  const out = new Map();
  for (const r of rows) out.set(r.item_id, [...(out.get(r.item_id) ?? []), r]);
  return out;
}

async function catalogRows(env, { admin }) {
  const [cats, items, images, variants] = await env.DB.batch([
    env.DB.prepare(admin ? "SELECT id, slug, name, position FROM catalog_categories ORDER BY position, id" : "SELECT slug, name FROM catalog_categories ORDER BY position, id"),
    env.DB.prepare(`${ITEMS_SQL}${admin ? "" : " WHERE i.active = 1"} ORDER BY i.position, i.id`),
    env.DB.prepare("SELECT item_id, image_key, alt FROM catalog_images ORDER BY item_id, position, id"),
    env.DB.prepare("SELECT * FROM catalog_variants ORDER BY item_id, position, id"),
  ]);
  const imagesBy = groupBy(images.results);
  const variantsBy = groupBy(variants.results);
  const items_ = items.results.map((r) => itemView(r, { images: imagesBy.get(r.id) ?? [], variants: variantsBy.get(r.id) ?? [] }, { admin }));
  return { categories: cats.results, items: items_ };
}

async function publicCatalog(_request, env) {
  return json(200, await catalogRows(env, { admin: false }), { "Cache-Control": PUBLIC_CACHE });
}

async function adminCatalog(_request, env) {
  return json(200, await catalogRows(env, { admin: true }));
}

function objectList(body, key, max, message) {
  const list = body[key];
  if (list === undefined || list === null) return null;
  if (!Array.isArray(list) || list.length > max) throw new HttpError(400, message);
  for (const x of list) if (!x || typeof x !== "object" || Array.isArray(x)) throw new HttpError(400, message);
  return list;
}

function imagesOf(body) {
  const list = objectList(body, "images", MAX_IMAGES, `En fazla ${MAX_IMAGES} görsel eklenebilir.`);
  if (!list) return null;
  return list.map((img, position) => {
    const key = text(img, "imageKey", { max: 60, required: true });
    if (!MEDIA_KEY.test(key)) throw new HttpError(400, "Görsel geçersiz.");
    return { key, alt: text(img, "alt", { max: 200 }), position };
  });
}

function optionsOf(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length > MAX_OPTIONS) throw new HttpError(400, `Bir seçenekte en fazla ${MAX_OPTIONS} özellik olabilir.`);
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const name = String(k).trim();
    const value = typeof v === "string" ? v.trim() : "";
    if (!name || name.length > 30 || !value || value.length > 60) throw new HttpError(400, "Seçenek özelliği geçersiz.");
    out[name] = value;
  }
  return out;
}

function variantsOf(body) {
  const list = objectList(body, "variants", MAX_VARIANTS, `En fazla ${MAX_VARIANTS} seçenek eklenebilir.`);
  if (!list) return null;
  const seen = new Set();
  return list.map((v, position) => {
    const label = text(v, "label", { max: 80, required: true });
    const id = label.toLocaleLowerCase("tr");
    if (seen.has(id)) throw new HttpError(400, `"${label}" seçeneği iki kez var.`);
    seen.add(id);
    return {
      id: int(v, "id", { min: 1 }),
      label,
      options: JSON.stringify(optionsOf(v.options)),
      price: int(v, "price", { min: 0, max: MAX_AMOUNT }),
      stock: int(v, "stock", { min: 0, max: MAX_AMOUNT }),
      sku: text(v, "sku", { max: 60 }),
      active: v.active === false || v.active === "false" || v.active === 0 ? 0 : 1,
      position,
    };
  });
}

async function freeSlug(env, name, ownId) {
  const base = slugOf(name) || "item";
  for (let n = 1; n < 1000; n++) {
    const slug = n === 1 ? base : `${base.slice(0, 55)}-${n}`;
    const row = await env.DB.prepare("SELECT id FROM catalog_items WHERE slug = ?").bind(slug).first();
    if (!row || row.id === ownId) return slug;
  }
  throw new HttpError(409, "Bu adla çok fazla kayıt var.");
}

async function saveChildren(env, itemId, images, variants) {
  const statements = [];
  if (images) {
    statements.push(env.DB.prepare("DELETE FROM catalog_images WHERE item_id = ?").bind(itemId));
    for (const img of images)
      statements.push(env.DB.prepare("INSERT INTO catalog_images (item_id, image_key, alt, position) VALUES (?, ?, ?, ?)").bind(itemId, img.key, img.alt, img.position));
  }
  if (variants) {
    const existing = new Set((await env.DB.prepare("SELECT id FROM catalog_variants WHERE item_id = ?").bind(itemId).all()).results.map((r) => r.id));
    const kept = new Set();
    for (const v of variants) {
      if (v.id && existing.has(v.id)) {
        kept.add(v.id);
        statements.push(
          env.DB.prepare("UPDATE catalog_variants SET label = ?, options = ?, price_minor = ?, stock = ?, sku = ?, active = ?, position = ? WHERE id = ? AND item_id = ?").bind(
            v.label,
            v.options,
            v.price,
            v.stock,
            v.sku,
            v.active,
            v.position,
            v.id,
            itemId,
          ),
        );
      } else
        statements.push(
          env.DB.prepare("INSERT INTO catalog_variants (item_id, label, options, price_minor, stock, sku, active, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
            itemId,
            v.label,
            v.options,
            v.price,
            v.stock,
            v.sku,
            v.active,
            v.position,
          ),
        );
    }
    for (const id of existing) if (!kept.has(id)) statements.push(env.DB.prepare("DELETE FROM catalog_variants WHERE id = ?").bind(id));
  }
  if (statements.length) await env.DB.batch(statements);
}

function itemFields(body) {
  const currency = text(body, "currency", { max: 3 }).toUpperCase() || "TRY";
  if (!CURRENCIES.has(currency)) throw new HttpError(400, "Para birimi desteklenmiyor.");
  const imageKey = text(body, "imageKey", { max: 60 }) || null;
  if (imageKey && !MEDIA_KEY.test(imageKey)) throw new HttpError(400, "Görsel geçersiz.");
  return {
    name: text(body, "name", { max: 160, required: true }),
    description: text(body, "description", { max: 2000 }),
    price: int(body, "price", { min: 0, max: MAX_AMOUNT }),
    currency,
    imageKey,
    categoryId: int(body, "categoryId", { min: 1 }),
    duration: int(body, "duration", { min: 1, max: 24 * 60 }),
    active: body.active === false || body.active === "false" || body.active === 0 ? 0 : 1,
    position: int(body, "position", { min: 0, max: 100_000 }) ?? 0,
    stock: int(body, "stock", { min: 0, max: MAX_AMOUNT }),
    images: imagesOf(body),
    variants: variantsOf(body),
  };
}

async function createItem(request, env) {
  const f = itemFields(await readJson(request));
  const slug = await freeSlug(env, f.name, null);
  const row = await env.DB.prepare(
    `INSERT INTO catalog_items (category_id, name, description, price_minor, currency, image_key, duration_min, active, position, stock, slug, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(f.categoryId, f.name, f.description, f.price, f.currency, f.imageKey, f.duration, f.active, f.position, f.stock, slug, nowIso())
    .first();
  await saveChildren(env, row.id, f.images, f.variants);
  return json(201, { id: row.id, slug });
}

async function updateItem(request, env, _ctx, m) {
  const id = Number(m[1]);
  const f = itemFields(await readJson(request));
  const current = await env.DB.prepare("SELECT slug FROM catalog_items WHERE id = ?").bind(id).first();
  if (!current) throw new HttpError(404, "Kayıt bulunamadı.");
  const slug = current.slug ?? (await freeSlug(env, f.name, id));
  await env.DB.prepare(
    `UPDATE catalog_items SET category_id = ?, name = ?, description = ?, price_minor = ?, currency = ?, image_key = ?,
     duration_min = ?, active = ?, position = ?, stock = ?, slug = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(f.categoryId, f.name, f.description, f.price, f.currency, f.imageKey, f.duration, f.active, f.position, f.stock, slug, nowIso(), id)
    .run();
  await saveChildren(env, id, f.images, f.variants);
  return json(200, { ok: true, slug });
}

async function deleteItem(_request, env, _ctx, m) {
  const id = Number(m[1]);
  if (!(await env.DB.prepare("SELECT id FROM catalog_items WHERE id = ?").bind(id).first())) throw new HttpError(404, "Kayıt bulunamadı.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM catalog_images WHERE item_id = ?").bind(id),
    env.DB.prepare("DELETE FROM catalog_variants WHERE item_id = ?").bind(id),
    env.DB.prepare("DELETE FROM catalog_items WHERE id = ?").bind(id),
  ]);
  return json(200, { ok: true });
}

function categoryFields(body) {
  const name = text(body, "name", { max: 80, required: true });
  const slug = text(body, "slug", { max: 60 }) || slugOf(name);
  if (!SLUG.test(slug)) throw new HttpError(400, "Kategori kısa adı geçersiz.");
  return { name, slug, position: int(body, "position", { min: 0, max: 100_000 }) ?? 0 };
}

async function createCategory(request, env) {
  const f = categoryFields(await readJson(request));
  try {
    const row = await env.DB.prepare("INSERT INTO catalog_categories (slug, name, position) VALUES (?, ?, ?) RETURNING id").bind(f.slug, f.name, f.position).first();
    return json(201, { id: row.id });
  } catch {
    throw new HttpError(409, "Bu kısa adla bir kategori zaten var.");
  }
}

async function updateCategory(request, env, _ctx, m) {
  const f = categoryFields(await readJson(request));
  const r = await env.DB.prepare("UPDATE catalog_categories SET slug = ?, name = ?, position = ? WHERE id = ?").bind(f.slug, f.name, f.position, Number(m[1])).run();
  if (!r.meta?.changes) throw new HttpError(404, "Kategori bulunamadı.");
  return json(200, { ok: true });
}

async function deleteCategory(_request, env, _ctx, m) {
  const id = Number(m[1]);
  await env.DB.batch([
    env.DB.prepare("UPDATE catalog_items SET category_id = NULL WHERE category_id = ?").bind(id),
    env.DB.prepare("DELETE FROM catalog_categories WHERE id = ?").bind(id),
  ]);
  return json(200, { ok: true });
}

async function uploadImage(request, env) {
  if (!env.MEDIA) throw new HttpError(503, "Görsel deposu bağlı değil.");
  const type = (request.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new HttpError(415, "Yalnızca JPG, PNG, WebP veya AVIF yüklenebilir.");
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > IMAGE_LIMIT_BYTES) throw new HttpError(413, "Görsel en fazla 5 MB olabilir.");
  const body = await request.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > IMAGE_LIMIT_BYTES) throw new HttpError(413, "Görsel boş ya da 5 MB'tan büyük.");
  const key = `${randomKey(15)}.${ext}`;
  await env.MEDIA.put(key, body, { httpMetadata: { contentType: type } });
  return json(201, { key, url: `/media/${key}` });
}

async function serveImage(_request, env, _ctx, m) {
  if (!env.MEDIA) throw new HttpError(404, "Bulunamadı.");
  const obj = await env.MEDIA.get(m[1]);
  if (!obj) throw new HttpError(404, "Bulunamadı.");
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export default {
  id: "catalog",
  routes: [
    { method: "GET", path: /^\/api\/catalog$/, handle: publicCatalog },
    { method: "GET", path: /^\/media\/([A-Za-z0-9_-]{8,40}\.(?:jpg|png|webp|avif))$/, handle: serveImage },
    { method: "GET", path: /^\/api\/admin\/catalog$/, admin: true, handle: adminCatalog },
    { method: "POST", path: /^\/api\/admin\/catalog\/items$/, admin: true, handle: createItem },
    { method: "PUT", path: /^\/api\/admin\/catalog\/items\/(\d{1,10})$/, admin: true, handle: updateItem },
    { method: "DELETE", path: /^\/api\/admin\/catalog\/items\/(\d{1,10})$/, admin: true, handle: deleteItem },
    { method: "POST", path: /^\/api\/admin\/catalog\/categories$/, admin: true, handle: createCategory },
    { method: "PUT", path: /^\/api\/admin\/catalog\/categories\/(\d{1,10})$/, admin: true, handle: updateCategory },
    { method: "DELETE", path: /^\/api\/admin\/catalog\/categories\/(\d{1,10})$/, admin: true, handle: deleteCategory },
    { method: "POST", path: /^\/api\/admin\/media$/, admin: true, handle: uploadImage },
  ],
};
