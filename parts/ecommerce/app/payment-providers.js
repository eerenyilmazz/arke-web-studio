import { hmac, jsonSecret, randomKey, sameBytes } from "./core.js";

const encoder = new TextEncoder();
const EVENT_TYPES = new Set(["paid", "failed", "refunded"]);

export const TEST_SIGNATURE_HEADER = "X-Arke-Test-Signature";
export const TEST_CHECKOUT_PATH = "/api/payments/test/checkout/";

const testProvider = {
  id: "test",
  needs: [],
  allowed: (env) => env.ARKE_PAYMENT_TEST === "on",
  mode: () => "test",
  checkoutPage: (keys) => !keys.webhookSecret,
  async createSession(_env, keys, { returnUrl, notifyUrl }) {
    const sessionId = `test_${randomKey(12)}`;
    return { sessionId, redirectUrl: keys.webhookSecret ? returnUrl : `${new URL(notifyUrl).origin}${TEST_CHECKOUT_PATH}${sessionId}` };
  },
  async verify(_env, keys, request, raw) {
    if (!keys.webhookSecret) return null;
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

export function activeProvider(env) {
  const provider = PROVIDERS[env.ARKE_PAYMENT_PROVIDER];
  if (!provider || (provider.allowed && !provider.allowed(env))) return null;
  const keys = env.PAYMENT_KEYS === undefined && provider.needs.length === 0 ? {} : jsonSecret(env, "PAYMENT_KEYS");
  if (!keys || !provider.needs.every((k) => typeof keys[k] === "string" && keys[k])) return null;
  return { provider, keys };
}

export const paymentMode = (active) => (active.provider.mode ? active.provider.mode(active.keys) : "live");
