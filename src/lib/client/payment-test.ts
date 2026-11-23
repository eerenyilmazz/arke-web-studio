import { createHash } from "node:crypto";
import { readProductRecord } from "../../deploy/app.js";
import { PRODUCTS } from "../../products/registry.js";
import type { ClientPaths } from "../core/paths.js";
import { FACTORY_TEST_PROVIDER, paymentConfig } from "./payment-keys.js";

const PAID_STATES = new Set(["paid", "shipped", "delivered", "refunded"]);

export function takesPayments(paths: Pick<ClientPaths, "factoryDir">): boolean {
  try {
    return PRODUCTS[readProductRecord(paths).product].parts.includes("payments");
  } catch {
    return false;
  }
}

export function previewPaymentProvider(slug: string): string {
  const config = paymentConfig(slug);
  return config.provider && config.keys.test ? config.provider : FACTORY_TEST_PROVIDER;
}

const sha = (v: string): string => createHash("sha256").update(v).digest("hex");

export function paymentSetup(slug: string): string {
  const { keys } = paymentConfig(slug);
  return sha(JSON.stringify([previewPaymentProvider(slug), sha(keys.test ?? "")])).slice(0, 16);
}

export function paymentSetupFor(paths: Pick<ClientPaths, "factoryDir">, slug: string): string | null {
  return takesPayments(paths) ? paymentSetup(slug) : null;
}

export interface PaymentTestRow {
  readonly number: number;
  readonly ref: string;
  readonly status: string;
  readonly total_minor: number;
  readonly currency: string;
  readonly created_at: string;
  readonly provider: string;
  readonly mode: string;
  readonly pay_status: string;
  readonly amount_minor: number;
  readonly paid_at: string;
  readonly confirmed: number;
  readonly documents: number;
  readonly mails: number;
  readonly mails_sent: number;
}

export type CheckStatus = "pass" | "fail" | "warn" | "info";

export interface PaymentCheck {
  readonly id: "provider" | "mode" | "status" | "amount" | "documents" | "mail" | "refund";
  readonly label: string;
  readonly status: CheckStatus;
  readonly detail?: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export function paymentTestSql(since: string): string {
  if (!ISO.test(since)) throw new Error("since must be an ISO time");
  return [
    "SELECT o.id AS number, o.ref, o.status, o.total_minor, o.currency, o.created_at,",
    "p.provider, p.mode, p.status AS pay_status, p.amount_minor, p.updated_at AS paid_at,",
    "(SELECT COUNT(*) FROM payment_events e WHERE e.provider = p.provider AND e.session_id = p.session_id AND e.outcome IN ('paid', 'paid-late')) AS confirmed,",
    "(SELECT COUNT(*) FROM order_documents d WHERE d.order_id = o.id) AS documents,",
    "(SELECT COUNT(*) FROM order_notices n WHERE n.order_id = o.id) AS mails,",
    "(SELECT COUNT(*) FROM order_notices n WHERE n.order_id = o.id AND n.status = 'sent') AS mails_sent",
    "FROM payments p JOIN orders o ON o.id = p.order_id",
    `WHERE p.status IN ('paid', 'refunded') AND p.created_at >= '${since}'`,
    "ORDER BY p.id DESC LIMIT 1",
  ].join(" ");
}

export function paymentChecks(row: PaymentTestRow, opts: { readonly needsDocuments: boolean }): PaymentCheck[] {
  const checks: PaymentCheck[] = [
    { id: "provider", label: "Ödeme sağlayıcısından onay bildirimi geldi", status: row.confirmed > 0 ? "pass" : "fail" },
    {
      id: "mode",
      label: "Ödeme test modunda yapıldı",
      status: row.mode === "test" ? "pass" : "fail",
      ...(row.mode === "test" ? {} : { detail: "Bu ödeme gerçek modda alınmış; test için sağlayıcının test anahtarları kullanılmalı." }),
    },
    { id: "status", label: "Sipariş ödendi durumuna geçti", status: PAID_STATES.has(row.status) ? "pass" : "fail" },
    { id: "amount", label: "Ödenen tutar sipariş tutarıyla aynı", status: row.amount_minor === row.total_minor ? "pass" : "fail" },
  ];
  if (opts.needsDocuments)
    checks.push({ id: "documents", label: "Kabul edilen satış metinleri siparişle saklandı", status: row.documents > 0 ? "pass" : "fail" });
  checks.push(
    row.mails_sent > 0
      ? { id: "mail", label: "Onay e-postaları gönderildi", status: "pass" }
      : {
          id: "mail",
          label: "Onay e-postaları gönderildi",
          status: "warn",
          detail: row.mails > 0 ? "E-postalar sırada, henüz gitmedi." : "E-posta servisi bağlı değil; e-postalar denenmedi.",
        },
    row.pay_status === "refunded"
      ? { id: "refund", label: "İade denendi", status: "pass" }
      : { id: "refund", label: "İade denendi", status: "info", detail: "İsteğe bağlı: yönetim ekranından test siparişini iade edebilirsiniz." },
  );
  return checks;
}

export function parseD1Rows(out: string): Record<string, unknown>[] {
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start < 0 || end < start) throw new Error("no JSON in the wrangler output");
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{ results?: unknown; success?: boolean }>;
  const first = Array.isArray(parsed) ? parsed[0] : undefined;
  if (!first || first.success === false || !Array.isArray(first.results)) throw new Error("the query did not succeed");
  return first.results as Record<string, unknown>[];
}
