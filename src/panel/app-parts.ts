import { readProductRecord } from "../deploy/app.js";
import { clientSecretNames, saveClientSecret } from "../lib/core/accounts.js";
import { readDraftConfig } from "../lib/client/client.js";
import { adminLocale } from "../lib/client/admin-locale.js";
import { privacyProfile } from "../lib/client/privacy.js";
import { saleTerms } from "../lib/client/seller.js";
import { PAYMENT_PROVIDERS, type PaymentProviderInfo, paymentView } from "../lib/client/payment-keys.js";
import type { ClientPaths } from "../lib/core/paths.js";
import {
  ADMIN_PASSWORD_SECRET,
  hashAdminPassword,
  type InstallResult,
  installParts,
  NOTIFY_WEBHOOK_SECRET,
  newSessionSecret,
  readyFor,
  SESSION_SECRET,
} from "../parts/install.js";
import { PRODUCTS } from "../products/registry.js";

export function prepareAppParts(paths: ClientPaths, slug: string): InstallResult {
  const module = PRODUCTS[readProductRecord(paths).product];
  const result = installParts(paths, module);
  if (result.installed && !clientSecretNames(slug).some((s) => s.name === SESSION_SECRET)) saveClientSecret(slug, SESSION_SECRET, newSessionSecret());
  return result;
}

export function setAdminPassword(slug: string, password: string): void {
  saveClientSecret(slug, ADMIN_PASSWORD_SECRET, hashAdminPassword(password));
}

const WEBHOOK = /^https:\/\/[a-z0-9.-]+(?::\d{2,5})?\/[\x21-\x7e]{0,1800}$/i;

export function setNotifyWebhook(slug: string, url: string): void {
  if (!WEBHOOK.test(url.trim())) throw new Error("Bildirim adresi https:// ile başlayan geçerli bir web adresi olmalı.");
  saveClientSecret(slug, NOTIFY_WEBHOOK_SECRET, url.trim());
}

export function appPartsView(paths: ClientPaths, slug: string, providers: readonly PaymentProviderInfo[] = PAYMENT_PROVIDERS) {
  const record = readProductRecord(paths);
  const module = PRODUCTS[record.product];
  if (module.deploy !== "app") return { app: false as const };
  const set = new Set(clientSecretNames(slug).map((s) => s.name));
  const missing = (record.secrets ?? []).filter((n) => !set.has(n));
  return {
    app: true as const,
    product: module.id,
    parts: module.parts.filter((p) => readyFor(module, p)),
    pendingParts: module.parts.filter((p) => !readyFor(module, p) && p !== "site-kit" && p !== "motion"),
    adminPassword: set.has(ADMIN_PASSWORD_SECRET),
    notifyWebhook: set.has(NOTIFY_WEBHOOK_SECRET),
    missingSecrets: missing,
    privacy: privacyProfile((readDraftConfig(paths).business as { country?: string } | undefined)?.country),
    admin: adminLocale((readDraftConfig(paths).business as { country?: string } | undefined)?.country),
    ...(module.parts.includes("legal-pages") ? { sale: saleTerms(readDraftConfig(paths)) } : {}),
    ...(module.parts.includes("payments") ? { payment: paymentView(slug, providers) } : {}),
  };
}
