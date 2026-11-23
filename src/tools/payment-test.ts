import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FACTORY_ROOT, type FactoryConfig } from "../config.js";
import { readResources, type Runner } from "../deploy/app.js";
import { loadValidClient } from "../lib/client/client.js";
import {
  type PaymentCheck,
  type PaymentTestRow,
  parseD1Rows,
  paymentChecks,
  paymentSetup,
  paymentTestSql,
  previewPaymentProvider,
  takesPayments,
} from "../lib/client/payment-test.js";
import { saleTerms } from "../lib/client/seller.js";
import { run } from "../lib/core/exec.js";
import { contentHash, readJsonIfExists } from "../lib/core/files.js";
import { assertSlug } from "../lib/core/paths.js";
import { DEPLOYS_FILE, cloudflareCredentials } from "./shared.js";

const ACCEPTING_MARKETS = new Set(["tr", "uk", "eu"]);

export interface PaymentTest {
  readonly ready: boolean;
  readonly ok: boolean;
  readonly reason: string | null;
  readonly preview: { readonly url: string | null; readonly at: string } | null;
  readonly order: {
    readonly ref: string;
    readonly number: number;
    readonly amount: number;
    readonly currency: string;
    readonly provider: string;
    readonly mode: string;
    readonly at: string;
  } | null;
  readonly checks: readonly PaymentCheck[];
  readonly provider: string;
  readonly setup: string;
}

type Deploys = { preview?: { url?: string | null; at?: string; hash?: string } };

export async function readPaymentTest(factory: FactoryConfig, args: { slug: string }, runner: Runner = run): Promise<PaymentTest> {
  const slug = assertSlug(args.slug);
  const { paths, config } = loadValidClient(factory, slug);
  const provider = previewPaymentProvider();
  const base = { ok: false, order: null, checks: [], provider, setup: paymentSetup(slug, provider) };
  const stop = (reason: string, preview: PaymentTest["preview"] = null): PaymentTest => ({ ...base, ready: false, reason, preview });
  if (!takesPayments(paths)) return stop("Bu sitede ödeme yok.");
  const deployed = (readJsonIfExists(path.join(paths.factoryDir, DEPLOYS_FILE)) as Deploys | undefined)?.preview;
  if (!deployed?.at) return stop("Önizleme henüz yayınlanmadı. Önce önizlemeyi yayınlayın, sonra orada test siparişi verin.");
  const preview = { url: deployed.url ?? null, at: deployed.at };
  if (deployed.hash !== contentHash(paths.root))
    return stop("Önizleme sitenin son hâlini göstermiyor. Önizlemeyi yeniden yayınlayın, sonra test siparişini orada verin.", preview);
  const database = readResources(paths).preview?.database?.name;
  if (!database) return stop("Önizlemenin veritabanı bulunamadı. Önizlemeyi yeniden yayınlayın.", preview);
  const creds = cloudflareCredentials(config.hosting.model, slug);
  if (!creds) return stop("Cloudflare hesabı eklenmemiş, önizlemenin siparişleri okunamıyor.", preview);
  const wranglerJs = path.join(FACTORY_ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
  if (!existsSync(wranglerJs)) return stop("wrangler kurulu değil (npm install).", preview);

  const cwd = mkdtempSync(path.join(os.tmpdir(), "arke-pay-test-"));
  let rows: Record<string, unknown>[];
  try {
    const res = await runner(process.execPath, [wranglerJs, "d1", "execute", database, "--remote", "--json", "--command", paymentTestSql(deployed.at)], {
      cwd,
      timeoutMs: Math.min(factory.limits.deployTimeoutMs, 120_000),
      env: { CLOUDFLARE_API_TOKEN: creds.token, CLOUDFLARE_ACCOUNT_ID: creds.accountId, WRANGLER_SEND_METRICS: "false" },
      secrets: [creds.token],
      maxOutputChars: 60_000,
    });
    if (res.code !== 0) return stop("Önizlemenin siparişleri okunamadı. Cloudflare bağlantısını kontrol edip tekrar deneyin.", preview);
    rows = parseD1Rows(`${res.stdout}`);
  } catch {
    return stop("Önizlemenin siparişleri okunamadı. Biraz sonra tekrar deneyin.", preview);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  const row = rows[0] as PaymentTestRow | undefined;
  if (!row)
    return stop("Önizlemede bu yayından sonra ödenmiş bir test siparişi yok. Önizlemede bir sipariş verip test ödeme sayfasında ödemeyi onaylayın.", preview);
  const market = saleTerms(config as unknown as Record<string, unknown>).market;
  const checks = paymentChecks(row, { needsDocuments: market !== null && ACCEPTING_MARKETS.has(market) });
  return {
    ...base,
    ready: true,
    ok: checks.every((c) => c.status !== "fail"),
    reason: null,
    preview,
    order: {
      ref: row.ref,
      number: row.number,
      amount: row.total_minor,
      currency: row.currency,
      provider: row.provider,
      mode: row.mode,
      at: row.paid_at,
    },
    checks,
  };
}
