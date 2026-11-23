import { copyButton, h, toast } from "./core.js";
import { render } from "./router.js";

export function terminalFold(command) {
  return h(
    "details",
    { class: "small term-fold" },
    h("summary", { text: "Terminalden onaylamak istersen" }),
    h("div", { class: "cmd" }, h("code", { text: command }), copyButton(command)),
  );
}

const APPROVE_TITLES = { site: "Siteyi onayla (metin + görünüm)", production: "Yayın onayı", payment: "Ödeme testini onayla" };
const APPROVED_TOASTS = { site: "Site onaylandı.", production: "Yayın onayı verildi.", payment: "Ödeme testi onaylandı." };
const CHECK_BADGES = { pass: ["ok", "geçti"], fail: ["bad", "geçmedi"], warn: ["warn", "dikkat"], info: ["skip", "isteğe bağlı"] };

export function approveDialog(d, kind, extra = {}) {
  const slug = d.status.slug;
  const what = APPROVE_TITLES[kind];
  const code = h("input", {
    id: "approve-code",
    inputmode: "numeric",
    autocomplete: "off",
    maxlength: 6,
    pattern: "[0-9]{6}",
    placeholder: "6 haneli kod",
    class: "code-input",
  });
  const err = h("p", { class: "err", role: "alert" });
  const dialog = h("dialog", { class: "approve-dialog", "aria-labelledby": "approve-title" });
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  const submit = async (e) => {
    e.preventDefault();
    err.textContent = "";
    const res = await fetch(`/api/clients/${slug}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...extra, kind, code: code.value, pins: { hash: d.status.contentHash, distHash: d.status.lastBuild?.distHash ?? null } }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      err.textContent = data.error || "Onay verilemedi.";
      code.select();
      return;
    }
    close();
    toast(APPROVED_TOASTS[kind]);
    render();
  };
  dialog.append(
    h(
      "form",
      { method: "dialog", onsubmit: submit },
      h("h2", { id: "approve-title", text: what }),
      h("p", {
        class: "muted small",
        text: `${d.business.name || slug}: şu an ekranda gördüğün hâli onaylanır. Kod, paneli başlattığın terminalde "Onay kodu" satırında yazıyor.`,
      }),
      h("label", { for: "approve-code" }, "Onay kodu", code),
      err,
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn btn-ok", type: "submit" }, "Onayla"),
        h("button", { class: "btn", type: "button", onclick: close }, "Vazgeç"),
      ),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
  code.focus();
}

function money(amount, currency) {
  try {
    return new Intl.NumberFormat("tr-TR", { style: "currency", currency }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency}`;
  }
}

function paymentResult(t) {
  if (!t.ready) return [h("p", { class: "err", text: t.reason })];
  const o = t.order;
  return [
    h("p", { class: "small", text: `Sipariş #${o.number} · ${money(o.amount, o.currency)} · ${new Date(o.at).toLocaleString("tr-TR")}` }),
    h(
      "ul",
      { class: "pay-checks" },
      ...t.checks.map((c) => {
        const [tone, word] = CHECK_BADGES[c.status];
        return h(
          "li",
          {},
          h("span", { class: `badge ${tone}`, text: word }),
          h("span", { text: ` ${c.label}` }),
          c.detail && h("span", { class: "muted small", text: ` (${c.detail})` }),
        );
      }),
    ),
    !t.ok && h("p", { class: "err", text: "Geçmeyen kontroller var. Düzeltip önizlemede yeni bir test siparişi verin." }),
  ];
}

export function paymentTestDialog(d) {
  const slug = d.status.slug;
  const dialog = h("dialog", { class: "approve-dialog", "aria-labelledby": "pay-test-title" });
  const result = h("div", { class: "stack", "aria-live": "polite" }, h("p", { class: "muted small", text: "Önizlemedeki son test siparişi okunuyor…" }));
  const approve = h("button", { class: "btn btn-ok", type: "button", disabled: true }, "Onayla");
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.append(
    h(
      "div",
      { class: "stack" },
      h("h2", { id: "pay-test-title", text: "Ödeme testi" }),
      h("p", {
        class: "muted small",
        text: "Önizleme sitesinde normal bir müşteri gibi sipariş verin ve test ödeme sayfasında ödemeyi onaylayın. Kartınızdan para çekilmez. Sonra buradan kontrol edip onaylayın.",
      }),
      result,
      h("div", { class: "row" }, approve, h("button", { class: "btn", type: "button", onclick: close }, "Kapat")),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
  fetch(`/api/clients/${slug}/payment-test`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
    .then((t) => {
      result.replaceChildren(...paymentResult(t).filter(Boolean));
      if (t.ready && t.ok) {
        approve.disabled = false;
        approve.onclick = () => {
          close();
          approveDialog(d, "payment", { order: t.order.ref });
        };
      }
    })
    .catch(() => result.replaceChildren(h("p", { class: "err", text: "Ödeme testi okunamadı. Biraz sonra tekrar deneyin." })));
}
