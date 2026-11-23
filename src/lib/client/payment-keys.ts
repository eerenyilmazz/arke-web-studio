import { clientSecretNames, readClientSecrets, removeClientSecret, saveClientSecret } from "../core/accounts.js";

export const PAYMENT_PROVIDER_SECRET = "PAYMENT_PROVIDER";
export const PAYMENT_KEYS_SECRET = "PAYMENT_KEYS";
export const PAYMENT_KEYS_BY_MODE = { test: "PAYMENT_KEYS_TEST", live: "PAYMENT_KEYS_LIVE" } as const;
export type PaymentMode = keyof typeof PAYMENT_KEYS_BY_MODE;
export const FACTORY_TEST_PROVIDER = "test";

export interface PaymentField {
  readonly key: string;
  readonly label: string;
}

export interface PaymentProviderInfo {
  readonly id: string;
  readonly name: string;
  readonly fields: readonly PaymentField[];
}

export const PAYMENT_PROVIDERS: readonly PaymentProviderInfo[] = [];

const MAX_FIELD_CHARS = 500;
const OWN_SECRETS = new Set<string>([PAYMENT_PROVIDER_SECRET, PAYMENT_KEYS_SECRET, ...Object.values(PAYMENT_KEYS_BY_MODE)]);

export interface PaymentConfig {
  readonly provider: string | null;
  readonly keys: Readonly<Record<PaymentMode, string | null>>;
}

export function paymentConfig(slug: string): PaymentConfig {
  const s = readClientSecrets(slug);
  return {
    provider: s[PAYMENT_PROVIDER_SECRET] ?? null,
    keys: { test: s[PAYMENT_KEYS_BY_MODE.test] ?? null, live: s[PAYMENT_KEYS_BY_MODE.live] ?? null },
  };
}

export function paymentView(slug: string, providers: readonly PaymentProviderInfo[] = PAYMENT_PROVIDERS) {
  const names = new Set(clientSecretNames(slug).map((n) => n.name));
  const provider = paymentConfig(slug).provider;
  return {
    providers: providers.map(({ id, name, fields }) => ({ id, name, fields: fields.map(({ key, label }) => ({ key, label })) })),
    provider,
    providerName: providers.find((p) => p.id === provider)?.name ?? provider,
    keys: { test: names.has(PAYMENT_KEYS_BY_MODE.test), live: names.has(PAYMENT_KEYS_BY_MODE.live) },
  };
}

function known(id: string, providers: readonly PaymentProviderInfo[]): PaymentProviderInfo {
  const found = providers.find((p) => p.id === id);
  if (!found) throw new Error("Bu ödeme firması için hazır bağlantı yok.");
  return found;
}

export function choosePaymentProvider(slug: string, id: string, providers: readonly PaymentProviderInfo[] = PAYMENT_PROVIDERS): void {
  known(id, providers);
  if (paymentConfig(slug).provider === id) return;
  for (const name of Object.values(PAYMENT_KEYS_BY_MODE)) removeClientSecret(slug, name);
  saveClientSecret(slug, PAYMENT_PROVIDER_SECRET, id);
}

export function savePaymentKeys(
  slug: string,
  mode: PaymentMode,
  given: Readonly<Record<string, unknown>>,
  providers: readonly PaymentProviderInfo[] = PAYMENT_PROVIDERS,
): void {
  const id = paymentConfig(slug).provider;
  if (!id) throw new Error("Önce ödeme firmasını seçin.");
  const provider = known(id, providers);
  const keys: Record<string, string> = {};
  for (const { key, label } of provider.fields) {
    const v = given[key];
    if (typeof v !== "string" || !v.trim()) throw new Error(`"${label}" boş olamaz.`);
    if (v.length > MAX_FIELD_CHARS || /[\r\n]/.test(v)) throw new Error(`"${label}" geçersiz.`);
    keys[key] = v.trim();
  }
  saveClientSecret(slug, PAYMENT_KEYS_BY_MODE[mode], JSON.stringify(keys));
}

export function removePayment(slug: string): void {
  for (const name of OWN_SECRETS) removeClientSecret(slug, name);
}

export function modeFor(target: "preview" | "production"): PaymentMode {
  return target === "preview" ? "test" : "live";
}

export function paymentVars(config: PaymentConfig, target: "preview" | "production"): Record<string, string> {
  if (config.provider && config.keys[modeFor(target)]) return { ARKE_PAYMENT_PROVIDER: config.provider };
  return target === "preview" ? { ARKE_PAYMENT_PROVIDER: FACTORY_TEST_PROVIDER, ARKE_PAYMENT_TEST: "on" } : {};
}

export function paymentSecrets(secrets: Readonly<Record<string, string>>, config: PaymentConfig, target: "preview" | "production"): Record<string, string> {
  const out = Object.fromEntries(Object.entries(secrets).filter(([name]) => !OWN_SECRETS.has(name)));
  const keys = config.provider ? config.keys[modeFor(target)] : null;
  return keys ? { ...out, [PAYMENT_KEYS_SECRET]: keys } : out;
}
