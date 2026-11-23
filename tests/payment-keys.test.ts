import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { writeProductRecord } from "../src/deploy/app.js";
import {
  choosePaymentProvider,
  PAYMENT_PROVIDERS,
  paymentConfig,
  paymentSecrets,
  paymentVars,
  removePayment,
  savePaymentKeys,
} from "../src/lib/client/payment-keys.js";
import { clientSecretNames, readClientSecrets, saveClientSecret, saveCloudflare } from "../src/lib/core/accounts.js";
import type { RunOptions } from "../src/lib/core/exec.js";
import { contentHash } from "../src/lib/core/files.js";
import { clientPaths } from "../src/lib/core/paths.js";
import * as tools from "../src/tools.js";
import { COMPLETE_CONTENT, COMPLETE_PATCH, installStubTemplate } from "./helpers.js";
import { start, usePanelCleanup } from "./panel/harness.js";

usePanelCleanup();

const PROVIDERS = [
  {
    id: "acme",
    name: "Acme Pay",
    fields: [
      { key: "apiKey", label: "API anahtarı" },
      { key: "secretKey", label: "Gizli anahtar" },
    ],
  },
  { id: "other", name: "Other Pay", fields: [{ key: "token", label: "Token" }] },
];

function withAccounts<T>(fn: () => Promise<T> | T): Promise<T> {
  const keep = process.env.ARKE_ACCOUNTS_DIR;
  process.env.ARKE_ACCOUNTS_DIR = mkdtempSync(path.join(os.tmpdir(), "arke-pay-keys-"));
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      process.env.ARKE_ACCOUNTS_DIR = keep;
    });
}

describe("the shop's payment provider and keys", () => {
  it("accepts only a provider the factory has an adapter for, and only its own fields", () =>
    withAccounts(() => {
      expect(() => savePaymentKeys("k-co", "test", { apiKey: "a" }, PROVIDERS)).toThrow(/Önce ödeme firmasını seçin/);
      expect(() => choosePaymentProvider("k-co", "iyzico", PROVIDERS)).toThrow(/hazır bağlantı yok/);
      choosePaymentProvider("k-co", "acme", PROVIDERS);
      expect(() => savePaymentKeys("k-co", "test", { apiKey: "a" }, PROVIDERS)).toThrow(/"Gizli anahtar" boş olamaz/);
      expect(() => savePaymentKeys("k-co", "test", { apiKey: "a\nb", secretKey: "s" }, PROVIDERS)).toThrow(/geçersiz/);
      savePaymentKeys("k-co", "test", { apiKey: " test_a ", secretKey: "test_s", extra: "dropped" }, PROVIDERS);
      savePaymentKeys("k-co", "live", { apiKey: "live_a", secretKey: "live_s" }, PROVIDERS);
      expect(paymentConfig("k-co")).toEqual({
        provider: "acme",
        keys: { test: '{"apiKey":"test_a","secretKey":"test_s"}', live: '{"apiKey":"live_a","secretKey":"live_s"}' },
      });

      choosePaymentProvider("k-co", "acme", PROVIDERS);
      expect(paymentConfig("k-co").keys.live).not.toBeNull();
      choosePaymentProvider("k-co", "other", PROVIDERS);
      expect(paymentConfig("k-co")).toEqual({ provider: "other", keys: { test: null, live: null } });
      removePayment("k-co");
      expect(clientSecretNames("k-co")).toEqual([]);
    }));

  it("sends the test keys to the preview and the live keys to the live site, and nothing else of its own", () => {
    const stored = { ADMIN_PASSWORD_HASH: "h", PAYMENT_PROVIDER: "acme", PAYMENT_KEYS_TEST: "{t}", PAYMENT_KEYS_LIVE: "{l}", PAYMENT_KEYS: "{old}" };
    const config = { provider: "acme", keys: { test: "{t}", live: "{l}" } };
    expect(paymentSecrets(stored, config, "preview")).toEqual({ ADMIN_PASSWORD_HASH: "h", PAYMENT_KEYS: "{t}" });
    expect(paymentSecrets(stored, config, "production")).toEqual({ ADMIN_PASSWORD_HASH: "h", PAYMENT_KEYS: "{l}" });
    expect(paymentSecrets(stored, { provider: "acme", keys: { test: "{t}", live: null } }, "production")).toEqual({ ADMIN_PASSWORD_HASH: "h" });
    expect(paymentSecrets(stored, { provider: null, keys: { test: null, live: null } }, "preview")).toEqual({ ADMIN_PASSWORD_HASH: "h" });

    expect(paymentVars(config, "preview")).toEqual({ ARKE_PAYMENT_PROVIDER: "acme" });
    expect(paymentVars(config, "production")).toEqual({ ARKE_PAYMENT_PROVIDER: "acme" });
    expect(paymentVars({ provider: "acme", keys: { test: null, live: "{l}" } }, "preview")).toEqual({ ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on" });
    expect(paymentVars({ provider: null, keys: { test: null, live: null } }, "production")).toEqual({});
  });

  it("lists only adapters the Worker has, and never the factory's own test provider", () => {
    const source = readFileSync(path.resolve("parts", "ecommerce", "app", "payment-providers.js"), "utf8");
    const worker = /export const PROVIDERS = \{([^}]*)\}/.exec(source)?.[1] ?? "";
    const ids = worker
      .split(",")
      .map((e) => e.split(":")[0]!.trim().replace(/"/g, ""))
      .filter(Boolean);
    expect(ids).toContain("test");
    for (const p of PAYMENT_PROVIDERS) {
      expect(ids).toContain(p.id);
      expect(p.id).not.toBe("test");
    }
  });
});

describe("payment keys and the payment test in the panel", () => {
  it("stores the keys out of sight, sends them per target, and approves a test made with the shop's provider", () =>
    withAccounts(async () => {
      const ref = "q".repeat(24);
      const calls: string[][] = [];
      const row = { provider: "acme", mode: "test" };
      const paymentRunner = async (_cmd: string, args: readonly string[], _opts: RunOptions) => {
        calls.push(args.slice(1));
        const result = {
          number: 3,
          ref,
          status: "paid",
          total_minor: 9900,
          currency: "TRY",
          created_at: "2026-11-23T10:00:00.000Z",
          pay_status: "paid",
          amount_minor: 9900,
          paid_at: "2026-11-23T10:01:00.000Z",
          confirmed: 1,
          documents: 2,
          mails: 0,
          mails_sent: 0,
          ...row,
        };
        return { code: 0, stdout: JSON.stringify([{ results: [result], success: true }]), stderr: "" };
      };
      const { factory, base, auth } = await start(undefined, "123456", undefined, { paymentRunner, paymentProviders: PROVIDERS });
      const json = { ...auth, "Content-Type": "application/json" };
      installStubTemplate(factory.templatesDir);
      await tools.createClient(factory, { slug: "keys-co", businessName: "Keys Co", industry: "shop", hostingModel: "managed" });
      tools.updateClientConfig(factory, { slug: "keys-co", patch: COMPLETE_PATCH });
      tools.saveContent(factory, { slug: "keys-co", locale: "en", content: COMPLETE_CONTENT });
      const cp = clientPaths(factory.clientsRoot, "keys-co");
      writeProductRecord(cp, { product: "ecommerce" });
      saveClientSecret("keys-co", "ADMIN_PASSWORD_HASH", "h");

      const app = async () => (await (await fetch(`${base}/api/clients/keys-co/app`, { headers: auth })).json()) as { payment: Record<string, unknown> };
      expect((await app()).payment).toMatchObject({ provider: null, keys: { test: false, live: false }, providers: [{ id: "acme" }, { id: "other" }] });
      const put = (p: string, body: unknown) => fetch(`${base}/api/clients/keys-co/app/${p}`, { method: "PUT", headers: json, body: JSON.stringify(body) });
      expect((await put("payment-provider", { provider: "iyzico" })).status).toBe(400);
      expect((await put("payment-provider", { provider: "acme" })).status).toBe(200);
      expect((await put("payment-keys", { mode: "both", keys: {} })).status).toBe(400);
      const saved = await put("payment-keys", { mode: "test", keys: { apiKey: "sk_test_visible_never", secretKey: "ss_test" } });
      const text = await saved.text();
      expect(saved.status).toBe(200);
      expect(text).not.toContain("sk_test_visible_never");
      expect(JSON.parse(text).payment).toMatchObject({ provider: "acme", providerName: "Acme Pay", keys: { test: true, live: false } });
      expect(readClientSecrets("keys-co").PAYMENT_KEYS_TEST).toBe('{"apiKey":"sk_test_visible_never","secretKey":"ss_test"}');
      expect(readFileSync(path.join(process.env.ARKE_ACCOUNTS_DIR!, "clients", "keys-co.json"), "utf8")).not.toContain("sk_test_visible_never");

      expect((await tools.buildSite(factory, { slug: "keys-co" })).passed).toBe(true);
      expect(
        (await fetch(`${base}/api/clients/keys-co/approve`, { method: "POST", headers: json, body: JSON.stringify({ kind: "site", code: "123456" }) })).status,
      ).toBe(200);
      writeFileSync(
        path.join(cp.factoryDir, tools.DEPLOYS_FILE),
        JSON.stringify({ preview: { url: "https://p.workers.dev", at: "2026-11-23T09:00:00.000Z", hash: contentHash(cp.root) } }),
      );
      writeFileSync(path.join(cp.factoryDir, "resources.json"), JSON.stringify({ preview: { database: { name: "arke-keys-co-preview-db", id: "1" } } }));
      saveCloudflare({ accountId: "0123456789abcdef0123456789abcdef", token: "TokenTokenTokenTokenTokenTokenTok" });

      const test = (await (await fetch(`${base}/api/clients/keys-co/payment-test`, { headers: auth })).json()) as Record<string, unknown>;
      expect(test).toMatchObject({ ready: true, ok: true, provider: "acme", order: { ref, provider: "acme" } });
      expect(calls[0]!.slice(0, 3)).toEqual(["d1", "execute", "arke-keys-co-preview-db"]);
      const approve = (body: Record<string, unknown>) =>
        fetch(`${base}/api/clients/keys-co/approve`, { method: "POST", headers: json, body: JSON.stringify({ kind: "payment", code: "123456", ...body }) });
      expect((await approve({ order: "z".repeat(24) })).status).toBe(409);
      expect((await approve({ order: ref, code: "000000" })).status).toBe(403);
      expect((await approve({ order: ref })).status).toBe(200);
      const paymentApproval = async () =>
        (
          (await (await fetch(`${base}/api/clients/keys-co`, { headers: auth })).json()) as {
            approvals: Array<{ kind: string; valid: boolean; command: string | null }>;
          }
        ).approvals.find((a) => a.kind === "payment");
      expect(await paymentApproval()).toMatchObject({ valid: true, command: null });

      await put("payment-keys", { mode: "live", keys: { apiKey: "sk_live", secretKey: "ss_live" } });
      expect((await paymentApproval())?.valid).toBe(true);
      await put("payment-keys", { mode: "test", keys: { apiKey: "sk_test_2", secretKey: "ss_test" } });
      expect((await paymentApproval())?.valid).toBe(false);

      row.mode = "live";
      expect((await approve({ order: ref })).status).toBe(409);
      expect((await fetch(`${base}/api/clients/keys-co/app/payment`, { method: "DELETE", headers: auth })).status).toBe(200);
      expect(clientSecretNames("keys-co").map((s) => s.name)).toEqual(["ADMIN_PASSWORD_HASH", "SESSION_SECRET"]);
    }));
});
