import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import os from "node:os";
import { addApproval, approvalPins, approvalTargets } from "../../lib/client/approvals.js";
import { clientStatus, readDraftConfig } from "../../lib/client/client.js";
import { managedCloudflare } from "../../lib/core/accounts.js";
import { assertSlug, clientPaths } from "../../lib/core/paths.js";
import * as tools from "../../tools.js";
import { readPaymentTest } from "../../tools/payment-test.js";
import { HttpError, readJsonBody, sendJson, str } from "../http.js";
import { serialiseJob } from "../jobs.js";
import { type ApiDeps, type Route, SLUG, JSON_LIMIT, runOrConflict } from "./common.js";

function needsAccount(deps: ApiDeps, slug: string, res: ServerResponse): boolean {
  const model = (readDraftConfig(clientPaths(deps.factory.clientsRoot, slug)) as { hosting?: { model?: string } }).hosting?.model;
  if (model === "client" || managedCloudflare()) return false;
  sendJson(res, 409, { error: "Cloudflare hesabınız eklenmemiş. Yayın için hesabınızı ekleyiniz.", code: "no-cloudflare-account" });
  return true;
}

export const publishRoutes: Route[] = [
  { method: "POST", pattern: new RegExp(`^/api/clients/${SLUG}/build$`), handler: startBuild },
  { method: "POST", pattern: new RegExp(`^/api/clients/${SLUG}/deploy$`), handler: startDeploy },
  { method: "POST", pattern: new RegExp(`^/api/clients/${SLUG}/unpublish$`), handler: startUnpublish },
  { method: "POST", pattern: new RegExp(`^/api/clients/${SLUG}/rollback$`), handler: startRollback },
  { method: "POST", pattern: new RegExp(`^/api/clients/${SLUG}/preview$`), handler: showPreview },
  { method: "POST", pattern: new RegExp(`^/api/clients/${SLUG}/approve$`), handler: approveFromPanel },
  { method: "GET", pattern: new RegExp(`^/api/clients/${SLUG}/payment-test$`), handler: showPaymentTest },
];

const PANEL_APPROVALS = new Set(["site", "production", "payment"]);

async function showPaymentTest(deps: ApiDeps, _req: IncomingMessage, res: ServerResponse, [slug]: string[]): Promise<void> {
  sendJson(res, 200, await readPaymentTest(deps.factory, { slug: assertSlug(slug!) }, deps.paymentRunner));
}

async function approveFromPanel(deps: ApiDeps, req: IncomingMessage, res: ServerResponse, [slug]: string[]): Promise<void> {
  const s = assertSlug(slug!);
  const body = await readJsonBody(req, JSON_LIMIT);
  const kind = str(body, "kind", { max: 20 })!;
  const kinds = PANEL_APPROVALS.has(kind) ? approvalTargets(kind) : null;
  if (!kinds) throw new HttpError(400, "Onay türü site, production ya da payment olmalı.");
  if (deps.jobs.running()?.slug === s) throw new HttpError(409, "Bu müşteri için çalışan bir iş var. Bitince onayla.");
  if (deps.gate.locked) throw new HttpError(423, "Çok fazla yanlış kod girildi. Paneli kapatıp yeniden başlat (yeni kod çıkar).");
  if (!deps.gate.check(str(body, "code", { max: 12 }) ?? "")) {
    throw new HttpError(
      403,
      deps.gate.locked
        ? "Kod yanlış. Onay kilitlendi; paneli yeniden başlat."
        : `Kod yanlış. Kalan deneme: ${deps.gate.triesLeft}. Kod, paneli başlattığın terminalde yazıyor.`,
    );
  }
  const paths = clientPaths(deps.factory.clientsRoot, s);
  const pinsNow = kinds.map((k) => approvalPins(k, paths.root, paths.distDir, clientStatus(deps.factory, s).lastBuild));
  const seen = body.pins as { hash?: unknown; distHash?: unknown } | undefined;
  const last = pinsNow[pinsNow.length - 1]!;
  if (seen && (seen.hash !== last.hash || (last.distHash && seen.distHash !== last.distHash))) {
    throw new HttpError(409, "Site sen bakarken değişti. Sayfayı yenile, tekrar bak, sonra onayla.");
  }
  const payment = kind === "payment" ? await paymentEvidence(deps, s, str(body, "order", { max: 64 }) ?? "") : undefined;
  const at = new Date().toISOString();
  kinds.forEach((k, i) => {
    const { hash, distHash } = pinsNow[i]!;
    addApproval(paths.approvals, {
      kind: k,
      by: `panel:${os.userInfo().username}`,
      at,
      hash,
      ...(distHash ? { distHash } : {}),
      note: "panel",
      ...(payment ? { payment } : {}),
    });
  });
  sendJson(res, 200, { approved: kinds, at });
}

async function paymentEvidence(deps: ApiDeps, slug: string, order: string) {
  const test = await readPaymentTest(deps.factory, { slug }, deps.paymentRunner);
  if (!test.ready || !test.order) throw new HttpError(409, test.reason ?? "Önizlemede ödenmiş bir test siparişi yok.");
  if (test.order.ref !== order) throw new HttpError(409, "Önizlemede daha yeni bir test siparişi var. Sayfayı yenile, tekrar bak, sonra onayla.");
  if (!test.ok) throw new HttpError(409, "Ödeme testi kontrollerinden geçmeyenler var. Önce onları düzeltin.");
  return { order: test.order.ref, provider: test.order.provider, setup: test.setup };
}

function startBuild(deps: ApiDeps, _req: IncomingMessage, res: ServerResponse, [slug]: string[]): void {
  const s = assertSlug(slug!);
  const job = runOrConflict(() =>
    deps.jobs.startTask(
      s,
      "build",
      "Build",
      async (log) => {
        log("Şablon derleniyor ve kalite kontrolleri çalışıyor…");
        const r = await tools.buildSite(deps.factory, { slug: s });
        for (const c of r.checks) log(`${c.status.toUpperCase().padEnd(4)}  ${c.name}: ${c.detail}`);
        if (!r.passed)
          throw new Error(
            `Build kontrolleri geçmedi. ${r.checks
              .filter((c) => c.status === "fail")
              .map((c) => c.name)
              .join(", ")}`,
          );
        return "Build geçti. Önizlemeyi açıp görsel kontrol listesiyle bakın, sonra görsel onayı terminalden verin.";
      },
      "Build al.",
    ),
  );
  sendJson(res, 202, serialiseJob(job));
}

async function startDeploy(deps: ApiDeps, req: IncomingMessage, res: ServerResponse, [slug]: string[]): Promise<void> {
  const s = assertSlug(slug!);
  const body = await readJsonBody(req, JSON_LIMIT);
  const target = body.target === "production" ? "production" : body.target === "preview" ? "preview" : null;
  if (!target) throw new HttpError(400, "Hedef preview ya da production olmalı.");
  const dryRun = body.dryRun === true;
  if (!dryRun && needsAccount(deps, s, res)) return;
  const job = runOrConflict(() =>
    deps.jobs.startTask(
      s,
      "deploy",
      `Yayın: ${target}${dryRun ? " (deneme)" : ""}`,
      async (log) => {
        log("Onaylar ve build kontrol ediliyor, wrangler çalışıyor…");
        const allowDestructive = body.allowDestructive === true && body.confirm === s;
        const r = await tools.deploy(deps.factory, { slug: s, target, dryRun, allowDestructive, log });
        if (r.outputTail) log(r.outputTail);
        return dryRun
          ? "Deneme başarılı; hiçbir şey yüklenmedi."
          : r.url
            ? `Yayında: ${r.url}`
            : "Yüklendi. Adres wrangler çıktısında bulunamadı; Cloudflare panelinden bakın.";
      },
      target === "production" ? `Siteyi canlıya al${dryRun ? " (deneme)" : ""}.` : `Önizlemeyi yayınla${dryRun ? " (deneme)" : ""}.`,
    ),
  );
  sendJson(res, 202, serialiseJob(job));
}

async function startUnpublish(deps: ApiDeps, req: IncomingMessage, res: ServerResponse, [slug]: string[]): Promise<void> {
  const s = assertSlug(slug!);
  tools.getClientStatus(deps.factory, { slug: s });
  const body = await readJsonBody(req, JSON_LIMIT);
  const target = body.target === "production" ? "production" : body.target === "preview" ? "preview" : null;
  if (!target) throw new HttpError(400, "Hedef preview ya da production olmalı.");
  if (target === "production" && body.confirm !== s) throw new HttpError(400, "Canlı siteyi kaldırmak için müşterinin kısa adını (slug) aynen yazın.");
  if (needsAccount(deps, s, res)) return;
  const label = target === "production" ? "canlı site" : "önizleme";
  const job = runOrConflict(() =>
    deps.jobs.startTask(
      s,
      "unpublish",
      `Yayından kaldır: ${label}`,
      async (log) => {
        log("Cloudflare'den kaldırılıyor…");
        const r = await tools.undeploy(deps.factory, { slug: s, target });
        return r.alreadyRemoved
          ? `${r.worker} Cloudflare'de zaten yoktu. Müşterinin dosyaları duruyor; istediğinizde yeniden yayınlayabilirsiniz.`
          : `${r.worker} yayından kaldırıldı. Müşterinin dosyaları ve sürümleri duruyor; istediğinizde yeniden yayınlayabilirsiniz.`;
      },
      `${label[0]!.toUpperCase()}${label.slice(1)} yayından kaldırılsın.`,
    ),
  );
  sendJson(res, 202, serialiseJob(job));
}

async function showPreview(deps: ApiDeps, _req: IncomingMessage, res: ServerResponse, [slug]: string[]): Promise<void> {
  const s = assertSlug(slug!);
  const paths = clientPaths(deps.factory.clientsRoot, s);
  if (!existsSync(path.join(paths.distDir, "index.html"))) throw new HttpError(409, "Henüz build yok. Önce build alın.");
  const staticUrl = deps.preview.show(paths.distDir);
  if (!deps.appPreview?.isApp(deps.factory, s)) return sendJson(res, 200, { url: staticUrl, app: false });
  const r = await deps.appPreview.show(deps.factory, s).catch(() => ({ app: false as const, reason: "Mağaza parçaları bu bilgisayarda başlatılamadı." }));
  sendJson(res, 200, r.app ? { url: r.url, app: true, adminPassword: r.adminPassword } : { url: staticUrl, app: false, notice: r.reason });
}

async function startRollback(deps: ApiDeps, req: IncomingMessage, res: ServerResponse, [slug]: string[]): Promise<void> {
  const s = assertSlug(slug!);
  tools.getClientStatus(deps.factory, { slug: s });
  const body = await readJsonBody(req, JSON_LIMIT);
  const target = body.target === "production" ? "production" : body.target === "preview" ? "preview" : null;
  if (!target) throw new HttpError(400, "Hedef preview ya da production olmalı.");
  if (target === "production" && body.confirm !== s) throw new HttpError(400, "Canlı siteyi geri almak için müşterinin kısa adını (slug) aynen yazın.");
  if (needsAccount(deps, s, res)) return;
  const label = target === "production" ? "canlı site" : "önizleme";
  const job = runOrConflict(() =>
    deps.jobs.startTask(
      s,
      "rollback",
      `Önceki sürüme dön: ${label}`,
      async (log) => {
        log("Cloudflare'de önceki sürüm geri getiriliyor…");
        const r = await tools.rollback(deps.factory, { slug: s, target, by: os.userInfo().username });
        return `${r.worker} bir önceki sürüme döndü. Bilgisayarındaki dosyalar değişmedi; düzeltip yeniden yayınlayabilirsin.`;
      },
      `${label[0]!.toUpperCase()}${label.slice(1)} bir önceki sürüme dönsün.`,
    ),
  );
  sendJson(res, 202, serialiseJob(job));
}
