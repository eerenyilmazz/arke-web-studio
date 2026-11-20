// Hızlı Düzenleme: what the site shows today (colours, pages, services, texts, contact, form, images), one row each.
// A row opens its editor in the same card; every editor ends in the same action bar (changes, Vazgeç, apply) and sends
// the same requests as before, so the server side is unchanged. The editors with most code have their own files:
// edit-colors.js, edit-pages.js and edit-services.js.
import { h, ICON, svg } from "./core.js";
import { colorsEditor, paletteOf } from "./edit-colors.js";
import { editorShell, PAGE_TR, submitEdit } from "./edit-core.js";
import { contactEditor, formEditor, PROVIDERS, textEditor } from "./edit-forms.js";
import { pagesEditor } from "./edit-pages.js";
import { servicesEditor, servicesOf } from "./edit-services.js";
import { t } from "./i18n.js";
import { mediaEditor } from "./media.js";

export { PAGE_TR, submitEdit };

// ---------------------------------------------------------------- the overview

export const QUICK_EDITS = [
  { id: "colors", title: "Renk Paleti", icon: ICON.palette },
  { id: "pages", title: "Sayfalar", icon: ICON.pages },
  { id: "services", title: "Hizmetler ve Fiyatlar", icon: ICON.list },
  { id: "text", title: "Metin", icon: ICON.type },
  { id: "contact", title: "İletişim Bilgileri", icon: ICON.phone },
  { id: "form", title: "İletişim Formu", icon: ICON.inbox },
  { id: "files", title: "Logo ve Görseller", icon: ICON.image },
];

const imageCount = (d) => (d.assets?.length || 0) + (d.inbox?.length || 0);

/** One line under each row: the real value the site shows now, so the list reads like the site's inventory. */
function summaryOf(id, d, palette) {
  const slug = d.status.slug;
  const sum = (...parts) => h("span", { class: "qe-sum" }, ...parts.filter(Boolean).map((p) => (p instanceof Node ? p : h("span", { text: p }))));
  switch (id) {
    case "colors": {
      const list = Object.entries(palette);
      return list.length
        ? sum(h("span", { class: "qe-swatches", "aria-hidden": "true" }, ...list.slice(0, 6).map(([, hex]) => swatchDot(hex))), `${list.length} renk`)
        : sum("Renk paleti henüz yok");
    }
    case "pages":
      // Names are translated one by one: the list itself is not a text the translator knows.
      return d.pages.length
        ? sum(h("span", { class: "qe-clip", "data-no-i18n": "", text: d.pages.map((p) => (PAGE_TR[p] ? t(PAGE_TR[p]) : p)).join(", ") }))
        : sum("Sayfa yok");
    case "services": {
      const list = servicesOf(d);
      const priced = list.filter((x) => x.price).length;
      return sum(list.length ? `${list.length} hizmet` : "Hizmet listesi boş", priced ? `${priced} tanesi fiyatlı` : null);
    }
    case "text":
      return sum("Başlıklar, paragraflar, butonlar ve arama açıklamaları");
    case "contact": {
      const c = d.contact || {};
      const known = [c.phone, c.email].filter(Boolean);
      return known.length ? sum(...known.map((v) => h("span", { class: "qe-clip", text: v, "data-no-i18n": "" }))) : sum("Telefon ve e-posta eksik");
    }
    case "form": {
      const f = d.status.contactForm;
      return f ? sum(h("span", { class: "pill-ok", text: "Bağlı" }), PROVIDERS.find((p) => p.test.test(f.action))?.name || "Form servisi") : sum("Kurulmadı");
    }
    default: {
      const n = imageCount(d);
      return sum(
        d.logo ? h("img", { class: "qe-logo", src: `/api/clients/${slug}/assets/${encodeURIComponent(d.logo.replace(/^assets\//, ""))}`, alt: "" }) : null,
        d.logo ? "Logo var" : "Logo yok",
        n ? `${n} görsel` : null,
      );
    }
  }
}

export function swatchDot(hex) {
  const dot = h("span", { class: "qe-dot" });
  dot.style.background = hex;
  return dot;
}

/** The Hızlı Düzenleme card: the list of rows, or the open editor with a way back. */
export async function quickEditCard(d, open, setOpen) {
  const card = h("section", { class: "card quick qe" });
  if (open) {
    card.classList.add("is-open");
    card.append(await editForm(open, d, () => setOpen(null)));
    return card;
  }
  const palette = await paletteOf(d);
  card.append(
    h("div", { class: "card-head" }, h("h3", { text: "Hızlı Düzenleme" }), h("span", { class: "muted small", text: "Talimat yazmanıza gerek yoktur" })),
    h(
      "ul",
      { class: "qe-list", role: "list" },
      ...QUICK_EDITS.map((q) =>
        h(
          "li",
          {},
          h(
            "button",
            { type: "button", class: "qe-row", "data-edit": q.id, onclick: () => setOpen(q.id) },
            h("span", { class: "qe-ico" }, svg(q.icon, 18, 1.8)),
            h("span", { class: "qe-main" }, h("span", { class: "qe-title", text: q.title }), summaryOf(q.id, d, palette)),
            h("span", { class: "qe-go" }, svg(ICON.chevronRight, 16, 2)),
          ),
        ),
      ),
    ),
  );
  return card;
}

/** One editor, chosen in the overview. */
export async function editForm(id, d, back = () => undefined) {
  switch (id) {
    case "colors":
      return colorsEditor(d, back);
    case "pages":
      return pagesEditor(d, back);
    case "services":
      return servicesEditor(d, back);
    case "text":
      return textEditor(d, back);
    case "contact":
      return contactEditor(d, back);
    case "form":
      return formEditor(d, back);
    default:
      return editorShell({
        title: "Logo ve Görseller",
        note: "Logo ve fotoğrafları buraya yükleyin. Logo seçimi sizdedir; agent yalnızca seçtiğiniz dosyayı logo olarak kullanır.",
        back,
        body: mediaEditor(d.status.slug, d.inbox, d.assets, d.logo, { bare: true }),
      });
  }
}

// ---------------------------------------------------------------- colours
