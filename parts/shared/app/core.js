const SESSION_COOKIE = "__Host-arke_admin";
const SESSION_HOURS = 12;
const LOGIN_FAILS_ALLOWED = 5;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const PBKDF2_PREFIX = "pbkdf2-sha256";
const JSON_LIMIT_BYTES = 64 * 1024;

const encoder = new TextEncoder();

const EN_EXACT = {
  "Gönderilen veri çok büyük.": "The data sent is too large.",
  "Geçersiz veri.": "Invalid data.",
  "Çok fazla deneme. Lütfen biraz sonra tekrar deneyin.": "Too many attempts. Please try again in a moment.",
  "Yönetim ekranı henüz kurulmadı.": "The admin screen is not set up yet.",
  "Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.": "Too many wrong attempts. Try again in 15 minutes.",
  "Parola hatalı.": "Wrong password.",
  "Arama çok uzun.": "The search is too long.",
  "Silinecek kayıtları seçin.": "Choose the records to delete.",
  "İzin verilmeyen istek.": "Request not allowed.",
  "Veritabanı bağlı değil.": "The database is not connected.",
  "Oturum süresi doldu. Lütfen yeniden giriş yapın.": "Your session has expired. Please sign in again.",
  "İstek bu siteden gelmedi.": "The request did not come from this site.",
  "Bulunamadı.": "Not found.",
  "Beklenmeyen bir hata oluştu.": "An unexpected error occurred.",
  "Para birimi desteklenmiyor.": "This currency is not supported.",
  "Görsel geçersiz.": "Invalid image.",
  "Kayıt bulunamadı.": "Record not found.",
  "Kategori kısa adı geçersiz.": "Invalid category short name.",
  "Bu kısa adla bir kategori zaten var.": "A category with this short name already exists.",
  "Kategori bulunamadı.": "Category not found.",
  "Görsel deposu bağlı değil.": "Image storage is not connected.",
  "Yalnızca JPG, PNG, WebP veya AVIF yüklenebilir.": "Only JPG, PNG, WebP or AVIF can be uploaded.",
  "Görsel en fazla 5 MB olabilir.": "An image can be at most 5 MB.",
  "Görsel boş ya da 5 MB'tan büyük.": "The image is empty or larger than 5 MB.",
  "Durum geçersiz.": "Invalid status.",
  "Sipariş bulunamadı.": "Order not found.",
  "Bu durum değişikliği yapılamaz.": "This status change is not allowed.",
  "Sipariş bu arada değişti. Sayfayı yenileyin.": "The order changed in the meantime. Reload the page.",
  "Sepetiniz değişti. Lütfen kontrol edip tekrar deneyin.": "Your basket has changed. Please check it and try again.",
  "E-posta adresi geçersiz.": "Invalid email address.",
  "Telefon numarası geçersiz.": "Invalid phone number.",
  "Ülke geçersiz.": "Invalid country.",
  "Bu sipariş iade edilemez.": "This order cannot be refunded.",
  "Bu sipariş için alınmış bir ödeme yok.": "No payment was taken for this order.",
  "Ödeme sağlayıcısı bağlı değil.": "The payment provider is not connected.",
  "Kargo takip bağlantısı geçersiz.": "Invalid tracking link.",
  "Bu ülke için satış koşulları henüz hazır değil.": "The terms of sale for this country are not ready yet.",
  "Satış koşulları için işletme bilgileri eksik.": "The business details needed for the terms of sale are missing.",
  "Bu mağaza yurt dışına gönderim yapmıyor.": "This shop does not deliver abroad.",
  "Kargo ücreti henüz ayarlanmadı.": "The delivery charge has not been set up yet.",
  "Şirket adına fatura için unvan ve vergi numarası gerekli.": "A company invoice needs the company name and tax number.",
  "Vergi numarası geçersiz.": "The tax number is not valid.",
  "Tutar geçersiz.": "The amount is not valid.",
  "Kargo ücretini yazın; kargo ücretsizse 0 yazın.": "Enter the delivery charge; enter 0 if delivery is free.",
  "Satış koşullarını onaylamanız gerekiyor.": "Please accept the terms of sale.",
  "Satış koşulları güncellendi. Lütfen yeniden okuyup onaylayın.": "The terms of sale have changed. Please read and accept them again.",
  "İade ödeme sağlayıcısında yapılamadı. Biraz sonra tekrar deneyin.": "The payment provider could not make the refund. Try again in a moment.",
};
const EN_PATTERNS = [
  [/^"(.+)" boş olamaz\.$/, (m) => `"${m[1]}" cannot be empty.`],
  [/^"(.+)" en fazla (\d+) karakter olabilir\.$/, (m) => `"${m[1]}" can be at most ${m[2]} characters.`],
  [/^"(.+)" geçerli bir sayı olmalı\.$/, (m) => `"${m[1]}" must be a valid number.`],
  [/^En az (\d+) karakter yazın \(e-posta, telefon ya da ad\)\.$/, (m) => `Type at least ${m[1]} characters (email, phone or name).`],
];

export function localize(request, message) {
  if (request?.headers?.get("X-Arke-Lang") !== "en") return message;
  if (EN_EXACT[message]) return EN_EXACT[message];
  for (const [re, to] of EN_PATTERNS) {
    const m = re.exec(message);
    if (m) return to(m);
  }
  return message;
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

export function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...headers },
  });
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function readJson(request) {
  const type = request.headers.get("Content-Type") ?? "";
  const text = await request.text();
  if (text.length > JSON_LIMIT_BYTES) throw new HttpError(413, "Gönderilen veri çok büyük.");
  if (type.includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  try {
    const body = JSON.parse(text || "{}");
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {
  }
  throw new HttpError(400, "Geçersiz veri.");
}

export function text(body, key, { max, required = false } = {}) {
  const v = typeof body[key] === "string" ? body[key].trim() : body[key] == null ? "" : String(body[key]).trim();
  if (required && !v) throw new HttpError(400, `"${key}" boş olamaz.`);
  if (v.length > max) throw new HttpError(400, `"${key}" en fazla ${max} karakter olabilir.`);
  return v;
}

export function int(body, key, { min = 0, max = 2_000_000_000 } = {}) {
  const raw = body[key];
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `"${key}" geçerli bir sayı olmalı.`);
  return n;
}

export const nowIso = () => new Date().toISOString();
export const clientIp = (request) => request.headers.get("CF-Connecting-IP") ?? "local";

export async function clientKey(request, env) {
  return (await hmac(env.SESSION_SECRET || "arke-rate", clientIp(request))).slice(0, 22);
}

export async function recentHits(db, bucket, windowSeconds) {
  const since = Math.floor(Date.now() / 1000) - windowSeconds;
  await db.prepare("DELETE FROM rate_hits WHERE at < ?").bind(since - 86_400).run();
  const row = await db.prepare("SELECT COUNT(*) AS n FROM rate_hits WHERE bucket = ? AND at >= ?").bind(bucket, since).first();
  return Number(row?.n ?? 0);
}

export async function addHit(db, bucket) {
  await db.prepare("INSERT INTO rate_hits (bucket, at) VALUES (?, ?)").bind(bucket, Math.floor(Date.now() / 1000)).run();
}

export async function limit(db, bucket, max, windowSeconds) {
  if ((await recentHits(db, bucket, windowSeconds)) >= max) throw new HttpError(429, "Çok fazla deneme. Lütfen biraz sonra tekrar deneyin.");
  await addHit(db, bucket);
}

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyPassword(password, stored) {
  const [prefix, iter, salt, hash] = String(stored ?? "").split("$");
  const iterations = Number(iter);
  if (prefix !== PBKDF2_PREFIX || !Number.isInteger(iterations) || iterations < 10_000 || !salt || !hash) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(salt), iterations }, key, 256);
  return sameBytes(new Uint8Array(bits), unb64(hash));
}

export async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

export function jsonSecret(env, name) {
  const raw = env[name];
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export function randomKey(bytes = 18) {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function cookieValue(request, name) {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

async function sessionValid(request, env) {
  const value = cookieValue(request, SESSION_COOKIE);
  if (!value || !env.SESSION_SECRET) return false;
  const [exp, sig] = value.split(".");
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return sameBytes(encoder.encode(await hmac(env.SESSION_SECRET, exp)), encoder.encode(sig));
}

async function sessionCookie(env) {
  const exp = String(Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600);
  return `${SESSION_COOKIE}=${exp}.${await hmac(env.SESSION_SECRET, exp)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}`;
}

const CLEAR_COOKIE = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return origin !== null && origin === new URL(request.url).origin;
}

async function login(request, env) {
  if (!env.ADMIN_PASSWORD_HASH || !env.SESSION_SECRET) throw new HttpError(503, "Yönetim ekranı henüz kurulmadı.");
  const bucket = `login:${await clientKey(request, env)}`;
  if ((await recentHits(env.DB, bucket, LOGIN_WINDOW_SECONDS)) >= LOGIN_FAILS_ALLOWED)
    throw new HttpError(429, "Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.");
  const body = await readJson(request);
  const ok = await verifyPassword(text(body, "password", { max: 200 }), env.ADMIN_PASSWORD_HASH);
  if (!ok) {
    await addHit(env.DB, bucket);
    throw new HttpError(401, "Parola hatalı.");
  }
  return json(200, { ok: true }, { "Set-Cookie": await sessionCookie(env) });
}

function adminPage(html) {
  const nonce = randomKey(16);
  return new Response(html.replaceAll("{{NONCE}}", nonce), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow",
      ...SECURITY_HEADERS,
    },
  });
}

const DAY_MS = 86_400_000;
const MIN_QUERY = 3;
const MAX_ERASE = 500;
const RATE_ROWS_DAYS = 1;

export function privacySettings(env) {
  const days = (name, fallback) => {
    const n = Number(env[name]);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  };
  return {
    law: typeof env.ARKE_PRIVACY_LAW === "string" ? env.ARKE_PRIVACY_LAW : "GDPR",
    retentionDays: {
      messages: days("ARKE_RETENTION_MESSAGES_DAYS", 365),
      bookings: days("ARKE_RETENTION_BOOKINGS_DAYS", 365),
      orders: days("ARKE_RETENTION_ORDERS_DAYS", 6 * 365),
    },
    requestDays: days("ARKE_REQUEST_DAYS", 30),
  };
}

export const cutoffIso = (days, now = Date.now()) => new Date(now - days * DAY_MS).toISOString();

async function logPrivacy(env, action, count) {
  await env.DB.prepare("INSERT INTO privacy_log (action, count, at) VALUES (?, ?, ?)").bind(action, count, nowIso()).run();
}

export async function purge(env, parts, now = Date.now()) {
  if (!env.DB) return 0;
  const settings = privacySettings(env);
  let deleted = 0;
  for (const part of parts) if (part.personal?.purge) deleted += await part.personal.purge(env, settings, now);
  await env.DB.prepare("DELETE FROM rate_hits WHERE at < ?").bind(Math.floor(now / 1000) - RATE_ROWS_DAYS * 86_400).run();
  await logPrivacy(env, "purge", deleted);
  return deleted;
}

function privacyRoutes(parts) {
  const holders = parts.filter((p) => p.personal);
  const query = (request) => {
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().toLowerCase();
    if (q.length < MIN_QUERY) throw new HttpError(400, `En az ${MIN_QUERY} karakter yazın (e-posta, telefon ya da ad).`);
    if (q.length > 160) throw new HttpError(400, "Arama çok uzun.");
    return q;
  };
  const find = async (env, q) => (await Promise.all(holders.map(async (p) => (await p.personal.find(env, q)).map((r) => ({ part: p.id, ...r }))))).flat();
  return [
    {
      method: "GET",
      path: /^\/api\/admin\/privacy$/,
      admin: true,
      handle: async (_r, env) => {
        const last = await env.DB.prepare("SELECT action, count, at FROM privacy_log ORDER BY id DESC LIMIT 10").all();
        return json(200, { ...privacySettings(env), log: last.results });
      },
    },
    {
      method: "GET",
      path: /^\/api\/admin\/privacy\/find$/,
      admin: true,
      handle: async (request, env) => {
        const rows = await find(env, query(request));
        return json(200, { results: rows.map(({ part, id, name, contact, summary, created_at }) => ({ part, id, name, contact, summary, created_at })) });
      },
    },
    {
      method: "GET",
      path: /^\/api\/admin\/privacy\/export$/,
      admin: true,
      handle: async (request, env) => {
        const q = query(request);
        const rows = await find(env, q);
        await logPrivacy(env, "export", rows.length);
        return json(200, { exportedAt: nowIso(), query: q, records: rows }, { "Content-Disposition": `attachment; filename="kisisel-veri-${Date.now()}.json"` });
      },
    },
    {
      method: "POST",
      path: /^\/api\/admin\/privacy\/erase$/,
      admin: true,
      handle: async (request, env) => {
        const items = (await readJson(request)).items;
        if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ERASE) throw new HttpError(400, "Silinecek kayıtları seçin.");
        let erased = 0;
        for (const p of holders) {
          const ids = items.filter((i) => i?.part === p.id && Number.isInteger(i.id) && i.id > 0).map((i) => i.id);
          if (ids.length) erased += await p.personal.erase(env, ids);
        }
        await logPrivacy(env, "erase", erased);
        return json(200, { ok: true, erased });
      },
    },
  ];
}

export function createApp({ adminHtml, parts }) {
  const routes = [...parts.flatMap((p) => p.routes), ...privacyRoutes(parts)];
  const partIds = parts.map((p) => p.id);
  const settlers = parts.filter((p) => p.settle);
  const settle = async (env, ctx) => {
    if (!settlers.length) return;
    const work = Promise.all(settlers.map((p) => p.settle(env).catch((e) => console.error(`${p.id} settle failed`, e?.message ?? e))));
    if (ctx?.waitUntil) ctx.waitUntil(work);
    else await work;
  };
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      const p = url.pathname;
      try {
        if (p === "/admin" || p === "/admin/") {
          if (request.method !== "GET") throw new HttpError(405, "İzin verilmeyen istek.");
          return adminPage(adminHtml);
        }
        if (!p.startsWith("/api/") && !p.startsWith("/media/")) return env.ASSETS.fetch(request);
        if (!env.DB) throw new HttpError(503, "Veritabanı bağlı değil.");
        if (p === "/api/admin/login" && request.method === "POST") return await login(request, env);
        if (p === "/api/admin/logout" && request.method === "POST") return json(200, { ok: true }, { "Set-Cookie": CLEAR_COOKIE });
        if (p === "/api/admin/session" && request.method === "GET")
          return json(200, {
            signedIn: await sessionValid(request, env),
            parts: partIds,
            personal: parts.some((x) => x.personal),
            configured: Boolean(env.ADMIN_PASSWORD_HASH),
            lang: env.ARKE_ADMIN_LANG === "en" ? "en" : "tr",
            locale: typeof env.ARKE_LOCALE === "string" ? env.ARKE_LOCALE : "tr-TR",
          });
        for (const r of routes) {
          if (r.method !== request.method) continue;
          const m = r.path.exec(p);
          if (!m) continue;
          if (r.admin) {
            if (!(await sessionValid(request, env))) throw new HttpError(401, "Oturum süresi doldu. Lütfen yeniden giriş yapın.");
            if (request.method !== "GET" && !sameOrigin(request)) throw new HttpError(403, "İstek bu siteden gelmedi.");
          }
          const response = await r.handle(request, env, ctx, m);
          if (request.method !== "GET" && response.status < 400) await settle(env, ctx);
          return response;
        }
        throw new HttpError(404, "Bulunamadı.");
      } catch (error) {
        if (error instanceof HttpError) return json(error.status, { error: localize(request, error.message) });
        console.error("app error", error?.message ?? error);
        return json(500, { error: localize(request, "Beklenmeyen bir hata oluştu.") });
      }
    },
    async scheduled(_event, env, ctx) {
      const jobs = [["purge", purge(env, parts)], ...parts.filter((p) => p.cron).map((p) => [p.id, p.cron(env)])];
      const work = Promise.all(jobs.map(([name, job]) => job.catch((e) => console.error(`${name} failed`, e?.message ?? e))));
      if (ctx?.waitUntil) ctx.waitUntil(work);
      else await work;
    },
  };
}
