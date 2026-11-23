import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appPlanFor, appWranglerConfig, writeProductRecord } from "../src/deploy/app.js";
import { addApproval, approvalState } from "../src/lib/client/approvals.js";
import { type PaymentTestRow, parseD1Rows, paymentChecks, paymentSetup, paymentSetupFor, paymentTestSql } from "../src/lib/client/payment-test.js";
import { saveCloudflare } from "../src/lib/core/accounts.js";
import { choosePaymentProvider, type PaymentConfig, savePaymentKeys } from "../src/lib/client/payment-keys.js";
import type { RunOptions } from "../src/lib/core/exec.js";
import { contentHash } from "../src/lib/core/files.js";
import { clientPaths } from "../src/lib/core/paths.js";
import { PRODUCTS } from "../src/products/registry.js";
import * as tools from "../src/tools.js";
import { deployBlockers } from "../src/tools/deploy.js";
import { readPaymentTest } from "../src/tools/payment-test.js";
import { COMPLETE_CONTENT, COMPLETE_PATCH, tempFactory } from "./helpers.js";

const SLUG = "pay-co";
const keepDir = process.env.ARKE_ACCOUNTS_DIR;
beforeEach(() => {
  process.env.ARKE_ACCOUNTS_DIR = mkdtempSync(path.join(os.tmpdir(), "arke-pay-acc-"));
});
afterEach(() => {
  process.env.ARKE_ACCOUNTS_DIR = keepDir;
});

const ROW: PaymentTestRow = {
  number: 7,
  ref: "r".repeat(24),
  status: "paid",
  total_minor: 25000,
  currency: "TRY",
  created_at: "2026-11-23T10:00:00.000Z",
  provider: "test",
  mode: "test",
  pay_status: "paid",
  amount_minor: 25000,
  paid_at: "2026-11-23T10:01:00.000Z",
  confirmed: 1,
  documents: 2,
  mails: 2,
  mails_sent: 2,
};

const byId = (checks: ReturnType<typeof paymentChecks>) => Object.fromEntries(checks.map((c) => [c.id, c.status]));

describe("payment test checks", () => {
  it("passes a confirmed, test-mode, paid order with its terms, and names what failed", () => {
    expect(byId(paymentChecks(ROW, { needsDocuments: true }))).toEqual({
      provider: "pass",
      mode: "pass",
      status: "pass",
      amount: "pass",
      documents: "pass",
      mail: "pass",
      refund: "info",
    });
    expect(
      byId(paymentChecks({ ...ROW, mode: "live", confirmed: 0, amount_minor: 1, documents: 0, mails: 0, mails_sent: 0 }, { needsDocuments: true })),
    ).toMatchObject({
      provider: "fail",
      mode: "fail",
      amount: "fail",
      documents: "fail",
      mail: "warn",
    });
    expect(byId(paymentChecks({ ...ROW, documents: 0, pay_status: "refunded", status: "refunded" }, { needsDocuments: false }))).toEqual({
      provider: "pass",
      mode: "pass",
      status: "pass",
      amount: "pass",
      mail: "pass",
      refund: "pass",
    });
    expect(paymentChecks({ ...ROW, mails_sent: 0 }, { needsDocuments: false }).find((c) => c.id === "mail")?.detail).toMatch(/sırada/);
  });

  it("builds its query only from a real ISO time, and reads wrangler's JSON", () => {
    expect(paymentTestSql("2026-11-23T10:00:00.000Z")).toContain("p.created_at >= '2026-11-23T10:00:00.000Z'");
    expect(() => paymentTestSql("2026' OR 1=1 --")).toThrow();
    expect(parseD1Rows(`noise\n[{"results":[{"a":1}],"success":true}]\n`)).toEqual([{ a: 1 }]);
    expect(() => parseD1Rows(`[{"results":[],"success":false}]`)).toThrow();
    expect(() => parseD1Rows("no json")).toThrow();
  });
});

describe("payment test approval", () => {
  it("holds only for the payment setup it was given with", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "arke-pay-root-"));
    writeFileSync(path.join(root, "site.config.json"), "{}");
    const file = path.join(root, "approvals.json");
    const hash = contentHash(root);
    addApproval(file, {
      kind: "payment",
      by: "panel:test",
      at: "2026-11-23T10:00:00Z",
      hash,
      distHash: "d1",
      payment: { order: ROW.ref, provider: "test", setup: "s1" },
    });
    expect(approvalState(root, file, "d1", "s1").valid.payment?.payment?.order).toBe(ROW.ref);
    expect(approvalState(root, file, "d1", "s2").valid.payment).toBeNull();
    expect(approvalState(root, file, "d1").valid.payment).toBeNull();
    expect(approvalState(root, file, "d2", "s1").valid.payment).toBeNull();
    writeFileSync(path.join(root, "site.config.json"), '{"changed":true}');
    expect(approvalState(root, file, "d1", "s1").valid.payment).toBeNull();
  });

  it("changes the setup with the provider and the test keys, not with the live keys", () => {
    const providers = [{ id: "acme", name: "Acme Pay", fields: [{ key: "apiKey", label: "API anahtarı" }] }];
    const factoryOnly = paymentSetup(SLUG);
    choosePaymentProvider(SLUG, "acme", providers);
    expect(paymentSetup(SLUG)).toBe(factoryOnly);
    savePaymentKeys(SLUG, "test", { apiKey: "test_a" }, providers);
    const tested = paymentSetup(SLUG);
    expect(tested).not.toBe(factoryOnly);
    savePaymentKeys(SLUG, "live", { apiKey: "live_a" }, providers);
    expect(paymentSetup(SLUG)).toBe(tested);
    savePaymentKeys(SLUG, "test", { apiKey: "test_b" }, providers);
    expect(paymentSetup(SLUG)).not.toBe(tested);
  });

  it("blocks a live shop without its provider, live keys and a payment test made with that provider", () => {
    const build = { hash: "h1", passed: true, distHash: "d1", at: "2026-11-23T00:00:00Z" } as never;
    const all = { content: {}, visual: {}, production: {} };
    const config = (provider: string | null, live: string | null): PaymentConfig => ({ provider, keys: { test: provider ? "{}" : null, live } });
    const tested = (provider: string) => ({ ...all, payment: { payment: { order: "x", provider, setup: "s" } } });
    expect(deployBlockers("production", build, "h1", all, () => "d1")).toEqual([]);
    expect(deployBlockers("preview", build, "h1", all, () => "d1", { payments: config(null, null) })).toEqual([]);
    expect(deployBlockers("production", build, "h1", { ...all, payment: null }, () => "d1", { payments: config(null, null) })).toEqual([
      expect.stringMatching(/No payment provider is chosen/),
      expect.stringMatching(/Missing payment test approval/),
    ]);
    expect(deployBlockers("production", build, "h1", tested("test"), () => "d1", { payments: config(null, null) })).toEqual([
      expect.stringMatching(/No payment provider is chosen/),
    ]);
    expect(deployBlockers("production", build, "h1", tested("acme"), () => "d1", { payments: config("acme", null) })).toEqual([
      expect.stringMatching(/live payment keys are missing/),
    ]);
    expect(deployBlockers("production", build, "h1", tested("test"), () => "d1", { payments: config("acme", "{}") })).toEqual([
      expect.stringMatching(/made with "test", not with the shop's provider "acme"/),
    ]);
    expect(deployBlockers("production", build, "h1", tested("acme"), () => "d1", { payments: config("acme", "{}") })).toEqual([]);
  });

  it("puts the payment settings of each target into the shop's Worker config", () => {
    const plan = appPlanFor(PRODUCTS.ecommerce, { product: "ecommerce" }, "TR");
    expect(plan.payments).toBe(true);
    const vars = (paymentVars: Record<string, string>, p = plan) =>
      appWranglerConfig({ workerName: "w", compatibilityDate: "2026-01-01", plan: p, resources: {}, paymentVars }).vars as Record<string, string>;
    expect(vars({ ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on" })).toMatchObject({ ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on" });
    expect(vars({}).ARKE_PAYMENT_PROVIDER).toBeUndefined();
    const booking = appPlanFor(PRODUCTS.booking, { product: "booking" }, "TR");
    expect(booking.payments).toBeUndefined();
    expect(vars({ ARKE_PAYMENT_PROVIDER: "test" }, booking).ARKE_PAYMENT_PROVIDER).toBeUndefined();
  });
});

describe("reading the payment test from the preview", () => {
  async function shopClient() {
    const f = tempFactory();
    await tools.createClient(f, { slug: SLUG, businessName: "Pay Co", industry: "shop", hostingModel: "managed" });
    tools.updateClientConfig(f, { slug: SLUG, patch: COMPLETE_PATCH });
    tools.saveContent(f, { slug: SLUG, locale: "en", content: COMPLETE_CONTENT });
    const paths = clientPaths(f.clientsRoot, SLUG);
    writeProductRecord(paths, { product: "ecommerce" });
    return { f, paths };
  }

  function fakeD1(rows: unknown[]) {
    const calls: Array<{ args: string[]; opts: RunOptions }> = [];
    const runner = async (_cmd: string, args: readonly string[], opts: RunOptions) => {
      calls.push({ args: args.slice(1), opts });
      return { code: 0, stdout: JSON.stringify([{ results: rows, success: true }]), stderr: "" };
    };
    return { calls, runner };
  }

  it("says what is missing until a current preview has a paid test order, then checks it", async () => {
    const { f, paths } = await shopClient();
    const d1 = fakeD1([ROW]);
    expect(paymentSetupFor(paths, SLUG)).toBe(paymentSetup(SLUG));

    expect(await readPaymentTest(f, { slug: SLUG }, d1.runner)).toMatchObject({ ready: false, reason: expect.stringMatching(/henüz yayınlanmadı/) });
    const deploys = path.join(paths.factoryDir, tools.DEPLOYS_FILE);
    writeFileSync(deploys, JSON.stringify({ preview: { url: "https://p.workers.dev", at: "2026-11-23T09:00:00.000Z", hash: "old" } }));
    expect(await readPaymentTest(f, { slug: SLUG }, d1.runner)).toMatchObject({ ready: false, reason: expect.stringMatching(/son hâlini göstermiyor/) });
    writeFileSync(deploys, JSON.stringify({ preview: { url: "https://p.workers.dev", at: "2026-11-23T09:00:00.000Z", hash: contentHash(paths.root) } }));
    expect(await readPaymentTest(f, { slug: SLUG }, d1.runner)).toMatchObject({ ready: false, reason: expect.stringMatching(/veritabanı bulunamadı/) });
    writeFileSync(path.join(paths.factoryDir, "resources.json"), JSON.stringify({ preview: { database: { name: "arke-pay-co-preview-db", id: "1" } } }));
    expect(await readPaymentTest(f, { slug: SLUG }, d1.runner)).toMatchObject({ ready: false, reason: expect.stringMatching(/Cloudflare hesabı/) });
    expect(d1.calls).toHaveLength(0);

    saveCloudflare({ accountId: "0123456789abcdef0123456789abcdef", token: "TokenTokenTokenTokenTokenTokenTok" });
    const t = await readPaymentTest(f, { slug: SLUG }, d1.runner);
    expect(t).toMatchObject({
      ready: true,
      ok: true,
      order: { ref: ROW.ref, number: 7, amount: 25000, provider: "test", mode: "test" },
      setup: paymentSetup(SLUG),
    });
    expect(d1.calls[0]!.args.slice(0, 6)).toEqual(["d1", "execute", "arke-pay-co-preview-db", "--remote", "--json", "--command"]);
    expect(d1.calls[0]!.args[6]).toContain("p.created_at >= '2026-11-23T09:00:00.000Z'");
    expect(d1.calls[0]!.opts.secrets).toEqual(["TokenTokenTokenTokenTokenTokenTok"]);
    expect(d1.calls[0]!.args.join(" ")).not.toContain("TokenToken");

    expect(await readPaymentTest(f, { slug: SLUG }, fakeD1([]).runner)).toMatchObject({
      ready: false,
      reason: expect.stringMatching(/ödenmiş bir test siparişi yok/),
    });
    expect(await readPaymentTest(f, { slug: SLUG }, fakeD1([{ ...ROW, mode: "live" }]).runner)).toMatchObject({ ready: true, ok: false });
    const broken = async () => ({ code: 1, stdout: "", stderr: "Authentication error" });
    expect(await readPaymentTest(f, { slug: SLUG }, broken)).toMatchObject({ ready: false, reason: expect.stringMatching(/okunamadı/) });
  });
});
