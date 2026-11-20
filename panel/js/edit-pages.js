// Hızlı Düzenleme → Sayfalar: the standard pages on and off, one extra page, a blog post.
import { ask, h, isBusy } from "./core.js";
import { editorShell, PAGE_TR, submitEdit } from "./edit-core.js";
import { runAgent } from "./jobs.js";
import { actionBar, switchInput } from "./ui-kit.js";

const PAGE_DESC = {
  home: "Sitenin girişi; her zaman açık.",
  about: "İşletmenin hikâyesi, ekibi ve farkı.",
  services: "Hizmetler ve fiyatlar ayrıntılı listelenir.",
  gallery: "Fotoğraflar; fotoğraf yoksa eklenmez.",
  contact: "Adres, harita, saatler ve iletişim butonları.",
};

// ---------------------------------------------------------------- pages

export function pagesEditor(d, back) {
  const slug = d.status.slug;
  const busy = isBusy();
  const custom = d.template === "custom";
  // Standard pages first, then any page this site has beyond them (kept unless switched off).
  const ids = [...Object.keys(PAGE_TR), ...d.pages.filter((p) => !(p in PAGE_TR))];
  const diff = h("p", { class: "qe-diff small", "aria-live": "polite" });
  const bar = actionBar({
    applyLabel: "Sayfaları Uygula",
    onApply: (btn) => submitEdit(slug, "pages", { pages: rows.filter((r) => r.input.checked || r.pid === "home").map((r) => r.pid) }, btn),
    onReset: () => {
      for (const r of rows) r.input.checked = d.pages.includes(r.pid) || r.pid === "home";
      refresh();
    },
  });
  const rows = ids.map((pid) => {
    const sw = switchInput({ id: `pg-${pid}`, checked: d.pages.includes(pid) || pid === "home", disabled: pid === "home", label: PAGE_TR[pid] || pid });
    sw.input.addEventListener("change", () => refresh());
    const el = h(
      "li",
      { class: "pg-row" },
      h(
        "label",
        { for: sw.input.id, class: "pg-text" },
        h("span", { class: "pg-name" }, h("span", { text: PAGE_TR[pid] || pid, "data-no-i18n": pid in PAGE_TR ? null : "" }), h("span", { class: "pg-tag" })),
        h("span", { class: "muted small", text: PAGE_DESC[pid] || "Bu siteye özel ek sayfa." }),
      ),
      sw.el,
    );
    return { pid, input: sw.input, el };
  });
  const refresh = () => {
    const add = [];
    const remove = [];
    for (const r of rows) {
      const was = d.pages.includes(r.pid) || r.pid === "home";
      const tag = r.el.querySelector(".pg-tag");
      tag.textContent = r.input.checked === was ? "" : r.input.checked ? "eklenecek" : "kaldırılacak";
      tag.className = `pg-tag ${r.input.checked === was ? "" : r.input.checked ? "is-add" : "is-remove"}`;
      if (r.input.checked !== was) (r.input.checked ? add : remove).push(PAGE_TR[r.pid] || r.pid);
    }
    diff.textContent =
      add.length || remove.length ? "Kaldırılan sayfa menüden de çıkar. Eklenen sayfa marka kimliğine uygun tasarlanır; bilgi eksikse size sorulur." : "";
    bar.set(add.length + remove.length);
  };
  refresh();
  const body = h(
    "div",
    { class: "stack" },
    h("ul", { class: "pg-list", role: "list" }, ...rows.map((r) => r.el)),
    diff,
    custom ? h("div", { class: "qe-more" }, h("p", { class: "qe-label", text: "Yeni içerik" }), extraPageForm(slug, busy), blogForm(slug, busy)) : null,
  );
  return editorShell({ title: "Sayfalar", note: "Açık sayfalar sitede ve menüde yer alır.", back, body, bar: bar.el });
}

/** A page outside the five standard ones (Randevu, SSS, Kampanyalar…): designed by the agent in the site's brand. */
function extraPageForm(slug, busy) {
  const name = h("input", { type: "text", id: "xp-name", maxlength: 40, placeholder: "ör. Sıkça Sorulan Sorular" });
  const purpose = h("textarea", {
    id: "xp-purpose",
    rows: 3,
    maxlength: 1200,
    placeholder: "Sayfada ne olacak? Bildiğiniz bilgileri yazınız (ör. 6 soru-cevap: randevu, ödeme, iptal…). Bilgi yoksa agent size sorar, uydurmaz.",
  });
  const btn = h("button", { class: "btn btn-sm", type: "button", disabled: busy }, "Sayfayı Ekle");
  btn.onclick = async () => {
    if (name.value.trim().length < 2) {
      name.focus();
      return;
    }
    if (
      !(await ask({
        title: "Yeni sayfa ekle",
        body: `"${name.value.trim()}" sayfası sitenin tasarımıyla eklenecek ve menüye konacak. Önceki hâl Sürümler'de kalır.`,
        confirm: "Ekle",
      }))
    )
      return;
    runAgent(slug, "add-page", { name: name.value.trim(), purpose: purpose.value.trim() });
  };
  return h(
    "details",
    { class: "qe-fold" },
    h("summary", {}, h("span", { text: "Ek sayfa ekle" }), h("span", { class: "muted small", text: "SSS, kampanyalar, randevu…" })),
    h("div", { class: "stack-sm" }, h("label", { for: "xp-name" }, "Sayfa adı", name), h("label", { for: "xp-purpose" }, "İçerik", purpose), h("div", {}, btn)),
  );
}

/** One blog post: the agent writes it in the site's design and keeps a blog index; facts only. */
function blogForm(slug, busy) {
  const title = h("input", { type: "text", id: "bl-title", maxlength: 100, placeholder: "ör. Sakal bakımı: evde 5 kolay adım" });
  const notes = h("textarea", {
    id: "bl-notes",
    rows: 3,
    maxlength: 2000,
    placeholder: "İsteğe bağlı: anlatılmasını istediğiniz noktalar, müşterinin önerileri, kampanya bilgisi…",
  });
  const btn = h("button", { class: "btn btn-sm", type: "button", disabled: busy }, "Yazıyı Hazırla");
  btn.onclick = async () => {
    if (title.value.trim().length < 4) {
      title.focus();
      return;
    }
    if (
      !(await ask({
        title: "Blog yazısı",
        body: `"${title.value.trim()}" yazısı sitenin tasarımıyla yazılacak; blog sayfası ve menü bağlantısı eklenecek. Rakam, ödül ya da yorum uydurulmaz. Önceki hâl Sürümler'de kalır.`,
        confirm: "Hazırla",
      }))
    )
      return;
    runAgent(slug, "blog-post", { title: title.value.trim(), notes: notes.value.trim() });
  };
  return h(
    "details",
    { class: "qe-fold" },
    h("summary", {}, h("span", { text: "Blog yazısı yaz" }), h("span", { class: "muted small", text: "Blog sayfası yoksa eklenir" })),
    h(
      "div",
      { class: "stack-sm" },
      h("label", { for: "bl-title" }, "Konu / başlık", title),
      h("label", { for: "bl-notes" }, "Notlar", notes),
      h("div", {}, btn),
    ),
  );
}
