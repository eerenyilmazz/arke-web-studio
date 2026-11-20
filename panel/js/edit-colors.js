// Hızlı Düzenleme → Renkler: the palette by role, with the readability (contrast) check next to the pickers.
import { PALETTE_TR } from "./brand.js";
import { api, h, ICON, svg } from "./core.js";
import { editorShell, submitEdit } from "./edit-core.js";
import { actionBar } from "./ui-kit.js";

/** The colours as name → #rrggbb: the brand file for custom sites, the config palette for template sites. */
export async function paletteOf(d) {
  const raw =
    d.template === "custom" ? ((await api("GET", `/api/clients/${d.status.slug}/brand`).catch(() => null))?.brand?.palette ?? {}) : (d.design?.palette ?? {});
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => /^#[0-9a-f]{6}$/i.test(String(v))));
}

/** WCAG relative luminance and contrast ratio, for the readability check next to the pickers. */
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const AA_TEXT = 4.5;
const AA_LARGE = 3;
/**
 * Which colour is the page ground, which the text and which the brand colour. Names decide when they say it (background,
 * text, primary…); otherwise the lightest colour is the ground, the one that reads best on it is the text, and the most
 * saturated of the rest is the brand colour.
 */
function paletteRoles(pal) {
  const keys = Object.keys(pal);
  if (keys.length < 2) return {};
  const bgKey = pick(pal, ["background", "bg", "paper", "surface", "base"]) || [...keys].sort((a, b) => luminance(pal[b]) - luminance(pal[a]))[0];
  const textKey =
    pick(pal, ["text", "ink", "foreground", "body"]) ||
    keys.filter((k) => k !== bgKey).sort((a, b) => contrast(pal[b], pal[bgKey]) - contrast(pal[a], pal[bgKey]))[0];
  const rest = keys.filter((k) => k !== bgKey && k !== textKey);
  const mainKey = pick(pal, ["primary", "accent", "brand"]) || [...rest].sort((a, b) => saturation(pal[b]) - saturation(pal[a]))[0] || textKey;
  return { bgKey, textKey, mainKey };
}
const saturation = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return Math.max(r, g, b) - Math.min(r, g, b);
};
const pick = (pal, names) => names.map((n) => Object.keys(pal).find((k) => k.toLowerCase().includes(n))).find(Boolean);

export async function colorsEditor(d, back) {
  const slug = d.status.slug;
  const original = await paletteOf(d);
  const value = { ...original };
  const names = Object.keys(original);
  const { bgKey, textKey, mainKey } = paletteRoles(original);
  const preview = h(
    "div",
    { class: "sw-preview", "aria-hidden": "true" },
    h("strong", { text: "Başlık böyle görünür" }),
    h("p", { text: "Paragraf metni bu renkte okunur." }),
    h("span", { class: "sw-btn", text: "Buton" }),
  );
  const checks = h("ul", { class: "sw-checks" });
  const bar = actionBar({
    applyLabel: "Renkleri Uygula",
    onApply: (btn) => submitEdit(slug, "colors", { colors: { ...value } }, btn),
    onReset: () => {
      for (const n of names) setColour(n, original[n]);
    },
  });
  const cards = {};
  const refresh = () => {
    const bg = value[bgKey] || "#ffffff";
    const ink = value[textKey] || "#111111";
    const main = value[mainKey] || ink;
    preview.style.background = bg;
    preview.style.color = ink;
    const btn = preview.querySelector(".sw-btn");
    btn.style.background = main;
    btn.style.color = contrast(main, "#ffffff") >= contrast(main, "#000000") ? "#ffffff" : "#000000";
    const rows = [
      textKey && bgKey ? ["Yazı / zemin", contrast(ink, bg), AA_TEXT] : null,
      mainKey && bgKey && mainKey !== textKey ? [`${PALETTE_TR[mainKey] || mainKey} / zemin`, contrast(main, bg), AA_LARGE] : null,
    ].filter(Boolean);
    checks.replaceChildren(
      ...rows.map(([label, r, need]) =>
        h(
          "li",
          { class: r >= need ? "ok" : "bad" },
          h("span", { text: label }),
          h("span", { class: "sw-ratio", text: `${r.toFixed(1)}:1` }),
          h("span", { class: "sw-verdict", text: r >= need ? "Okunur" : "Zor okunur" }),
        ),
      ),
    );
    const changed = names.filter((n) => value[n].toLowerCase() !== original[n].toLowerCase()).length;
    const weak = rows.some(([, r, need]) => r < need);
    bar.set(changed, "");
    if (changed && weak) bar.el.querySelector(".qe-status").textContent = `${changed} değişiklik · okunurluk düşük`;
  };
  const setColour = (n, hex) => {
    value[n] = hex.toLowerCase();
    const c = cards[n];
    c.picker.value = value[n];
    c.code.value = value[n].toUpperCase();
    c.chip.style.background = value[n];
    c.code.removeAttribute("aria-invalid");
    c.reset.hidden = value[n] === original[n].toLowerCase();
    c.el.classList.toggle("changed", !c.reset.hidden);
    refresh();
  };
  const grid = h("div", { class: "sw-grid" });
  for (const n of names) {
    const picker = h("input", { type: "color", id: `col-${n}`, value: original[n].toLowerCase(), class: "sw-native" });
    const chip = h("label", { class: "sw-chip", for: picker.id, title: "Renk seç" }, picker);
    const code = h("input", {
      type: "text",
      class: "sw-code",
      maxlength: 7,
      spellcheck: "false",
      "aria-label": `${PALETTE_TR[n] || n} kodu`,
      "data-no-i18n": "",
    });
    const reset = h(
      "button",
      { type: "button", class: "icon-btn sw-reset", "aria-label": "Eski renge dön", title: "Eski renge dön", hidden: true },
      svg(ICON.undo, 15, 2),
    );
    const el = h(
      "div",
      { class: "sw-card" },
      chip,
      h("div", { class: "sw-meta" }, h("span", { class: "sw-label", text: PALETTE_TR[n] || n.replace(/[-_]/g, " ") }), code),
      reset,
    );
    cards[n] = { picker, chip, code, reset, el };
    picker.addEventListener("input", () => setColour(n, picker.value));
    code.addEventListener("input", () => {
      const v = code.value.trim().startsWith("#") ? code.value.trim() : `#${code.value.trim()}`;
      if (/^#[0-9a-f]{6}$/i.test(v)) setColour(n, v);
      else code.setAttribute("aria-invalid", "true");
    });
    code.addEventListener("blur", () => (code.value = value[n].toUpperCase()));
    reset.addEventListener("click", () => setColour(n, original[n]));
    grid.append(el);
  }
  for (const n of names) setColour(n, original[n]);
  const body = names.length
    ? h("div", { class: "stack" }, grid, h("div", { class: "sw-side" }, preview, h("div", {}, h("p", { class: "qe-label", text: "Okunurluk" }), checks)))
    : h("p", { class: "qe-empty", text: "Renk paleti henüz oluşturulmadı. Site hazırlanınca burada düzenlenir." });
  return editorShell({
    title: "Renk Paleti",
    note: "Renge tıklayın ya da kodunu yazın. Önizleme ve okunurluk anında güncellenir; uygulayınca sitenin her yerinde değişir.",
    back,
    body,
    bar: names.length ? bar.el : null,
  });
}
