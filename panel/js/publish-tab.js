import { approveDialog, paymentTestDialog } from "./approval.js";
import { deployProduction, rollbackSite, unpublish } from "./client-actions.js";
import { APPROVAL_NAMES, copyButton, h, isBusy, time } from "./core.js";
import { runTask } from "./jobs.js";
import { render } from "./router.js";

export function tabPublish(body, d) {
  const slug = d.status.slug;
  const dry = h("input", { type: "checkbox", id: "dry" });
  const busy = isBusy();
  const ld = d.lastDeploy;
  const site = d.approvals.filter((a) => a.kind === "content" || a.kind === "visual");
  const prod = d.approvals.find((a) => a.kind === "production");
  const pay = d.approvals.find((a) => a.kind === "payment");
  const siteOk = site.every((a) => a.valid);
  const nextStep = !d.distReady
    ? "Site henüz oluşturulmadı. Önce Düzenleme sekmesinden siteyi oluşturunuz."
    : !siteOk
      ? "Siteyi soldaki önizlemede inceleyip 1. adımdan onaylayınız."
      : pay && !pay.valid
        ? "Aşağıdan önizlemeyi yayınlayınız, önizlemede bir test siparişi verip ödeme testini onaylayınız."
        : prod && !prod.valid
          ? "Aşağıdan önizlemeyi yayınlayıp linki müşteriye gönderiniz. Müşteri beğenince yayın onayını veriniz."
          : "Onaylar tamam. Aşağıdan siteyi canlıya alabilirsiniz.";
  const firstSite = () => (siteOk ? null : h("span", { class: "muted small", text: " · önce 1. adım" }));
  body.append(
    h(
      "section",
      { class: "card stack" },
      h("h2", { text: "Onay" }),
      h("p", {
        class: "muted small",
        text: "Onayı sadece sen verirsin: panel, başlattığın terminalde yazan onay kodunu sorar (agent bu kodu göremez). Sitede her değişiklik onayı sıfırlar.",
      }),
      h("p", { class: "next-step small" }, h("strong", { text: "Sıradaki adım: " }), nextStep),
      h(
        "ol",
        { class: "approve-steps" },
        h(
          "li",
          { class: siteOk ? "ok" : "" },
          h("div", {}, h("strong", { text: "1. Siteyi onayla" }), h("span", { class: "muted small", text: " metin ve görünüm birlikte" })),
          siteOk
            ? h("span", { class: "badge ok", text: "onaylandı" })
            : h("button", { class: "btn btn-ok", type: "button", disabled: !d.distReady || isBusy(), onclick: () => approveDialog(d, "site") }, "Onayla"),
        ),
        pay &&
          h(
            "li",
            { class: pay.valid ? "ok" : "", id: "payment-test" },
            h(
              "div",
              {},
              h("strong", { text: "2. Ödeme testi" }),
              h("span", { class: "muted small", text: " önizlemede test siparişi verip ödeyin" }),
              firstSite(),
            ),
            pay.valid
              ? h("span", { class: "badge ok", text: "onaylandı" })
              : h(
                  "button",
                  { class: "btn btn-ok", type: "button", disabled: !siteOk || isBusy(), onclick: () => paymentTestDialog(d) },
                  "Kontrol et ve onayla",
                ),
          ),
        prod &&
          h(
            "li",
            { class: prod.valid ? "ok" : "" },
            h(
              "div",
              {},
              h("strong", { text: pay ? "3. Yayın onayı" : "2. Yayın onayı" }),
              h("span", { class: "muted small", text: " müşteri önizlemeyi beğenince" }),
              firstSite(),
            ),
            prod.valid
              ? h("span", { class: "badge ok", text: "onaylandı" })
              : h(
                  "button",
                  { class: "btn btn-ok", type: "button", disabled: !siteOk || isBusy(), onclick: () => approveDialog(d, "production") },
                  "Yayın onayı ver",
                ),
          ),
      ),
      h(
        "details",
        { class: "small" },
        h("summary", { text: "Terminalden onaylamak istersen (komutlar)" }),
        h(
          "ul",
          { class: "approvals" },
          ...d.approvals
            .filter((a) => a.command)
            .map((a) =>
              h(
                "li",
                {},
                h("strong", { text: APPROVAL_NAMES[a.kind] }),
                h("span", { class: `badge ${a.valid ? "ok" : "skip"}`, text: a.valid ? `verildi · ${time(a.at)}` : "yok" }),
                h("span", { class: "cmd" }, h("code", { text: a.command }), copyButton(a.command)),
              ),
            ),
        ),
        h("button", { class: "btn btn-sm", type: "button", onclick: render }, "Terminalden onayladım, ekranı yenile"),
      ),
    ),
    h(
      "section",
      { class: "card stack" },
      h("h2", { text: "Yayın" }),
      h("p", {
        class: "muted small",
        text: "Önizleme: site onayından sonra geçici bir adreste açılır, linki müşteriye gönder. Canlı: ayrıca yayın onayı gerekir.",
      }),
      h("label", { class: "choice", for: "dry" }, dry, "Deneme (hiçbir şey yüklemeden kontrol et)"),
      h(
        "div",
        { class: "row" },
        h(
          "button",
          { class: "btn btn-primary", type: "button", disabled: busy, onclick: () => runTask(slug, "deploy", { target: "preview", dryRun: dry.checked }) },
          "Önizleme yayınla",
        ),
        h("button", { class: "btn btn-danger", type: "button", disabled: busy, onclick: () => deployProduction(slug, dry.checked) }, "Canlıya al"),
      ),
      ld &&
        h(
          "p",
          { class: "small" },
          `Son yayın: ${ld.target === "production" ? "canlı" : "önizleme"} · ${time(ld.at)} `,
          ld.url && h("a", { href: ld.url, target: "_blank", rel: "noopener", text: ld.url }),
        ),
      h(
        "details",
        { class: "unpublish" },
        h("summary", { class: "small", text: "Yayından kaldır" }),
        h("p", {
          class: "muted small",
          text: "Siteyi Cloudflare'den kaldırır. Müşterinin dosyaları, sürümleri ve onayları durur; istediğinizde yeniden yayınlayabilirsiniz. Alan adı bağlıysa o bağlantı da kalkar.",
        }),
        h(
          "div",
          { class: "row" },
          h("button", { class: "btn", type: "button", disabled: busy, onclick: () => unpublish(slug, "preview") }, "Önizlemeyi kaldır"),
          h("button", { class: "btn btn-danger", type: "button", disabled: busy, onclick: () => unpublish(slug, "production") }, "Canlı siteyi kaldır"),
        ),
      ),
      h(
        "details",
        { class: "rollback" },
        h("summary", { class: "small", text: "Önceki sürüme dön" }),
        h("p", {
          class: "muted small",
          text: "Son yayın bir sorun çıkardıysa Cloudflare'deki bir önceki sürümü birkaç saniyede geri getirir. Bilgisayarındaki dosyalar değişmez.",
        }),
        h(
          "div",
          { class: "row" },
          h("button", { class: "btn", type: "button", disabled: busy, onclick: () => rollbackSite(slug, "preview") }, "Önizlemeyi geri al"),
          h("button", { class: "btn btn-danger", type: "button", disabled: busy, onclick: () => rollbackSite(slug, "production") }, "Canlı siteyi geri al"),
        ),
      ),
    ),
  );
}
