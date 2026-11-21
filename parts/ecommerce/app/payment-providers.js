import { hmac, randomKey, sameBytes } from "./core.js";

const encoder = new TextEncoder();
const EVENT_TYPES = new Set(["paid", "failed", "refunded"]);

export const TEST_SIGNATURE_HEADER = "X-Arke-Test-Signature";

const testProvider = {
  id: "test",
  needs: ["webhookSecret"],
  allowed: (env) => env.ARKE_PAYMENT_TEST === "on",
  async createSession(_env, _keys, { returnUrl }) {
    return { sessionId: `test_${randomKey(12)}`, redirectUrl: returnUrl };
  },
  async verify(_env, keys, request, raw) {
    const sent = request.headers.get(TEST_SIGNATURE_HEADER) ?? "";
    const want = await hmac(keys.webhookSecret, raw);
    if (!sent || !sameBytes(encoder.encode(sent), encoder.encode(want))) return null;
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!body || typeof body.id !== "string" || !EVENT_TYPES.has(body.type) || typeof body.session !== "string") return null;
    return { eventId: body.id, type: body.type, sessionId: body.session, amount: Number(body.amount), currency: String(body.currency ?? "") };
  },
  async refund(_env, keys, { idempotencyKey }) {
    if (keys.refuseRefunds) throw new Error("test provider refused the refund");
    return { refundId: `test_refund_${idempotencyKey}` };
  },
};

export const PROVIDERS = { test: testProvider };

export function paymentKeys(env) {
  if (typeof env.PAYMENT_KEYS !== "string" || !env.PAYMENT_KEYS) return null;
  try {
    const keys = JSON.parse(env.PAYMENT_KEYS);
    return keys && typeof keys === "object" && !Array.isArray(keys) ? keys : null;
  } catch {
    return null;
  }
}

export function activeProvider(env) {
  const provider = PROVIDERS[env.ARKE_PAYMENT_PROVIDER];
  if (!provider || (provider.allowed && !provider.allowed(env))) return null;
  const keys = paymentKeys(env);
  if (!keys || !provider.needs.every((k) => typeof keys[k] === "string" && keys[k])) return null;
  return { provider, keys };
}
