import { EN } from "./i18n-en.js";

export const LANGS = { tr: "Türkçe", en: "English" };
const ATTRS = ["placeholder", "title", "aria-label"];
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);
const STORE_KEY = "arke-lang";

let lang = "tr";
const exact = new Map(Object.entries(EN.exact));
const patterns = EN.patterns.map(([tr, en]) => ({
  re: new RegExp(
    `^${tr
      .split("{}")
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("([\\s\\S]+?)")}$`,
  ),
  en,
}));
export const missing = new Set();

export function getLang() {
  return lang;
}

export function locale() {
  return lang === "en" ? "en-GB" : "tr-TR";
}

const english = new Set([...exact.values()]);
const MAX_DEPTH = 3;

function translateCore(core, depth) {
  const hit = exact.get(core);
  if (hit !== undefined || depth >= MAX_DEPTH) return hit;
  for (const p of patterns) {
    const m = p.re.exec(core);
    if (!m) continue;
    let i = 1;
    return p.en.replace(/\{\}/g, () => part(m[i++] ?? "", depth + 1));
  }
  return undefined;
}

function part(text, depth) {
  const core = text.trim();
  const whole = translateCore(core, depth);
  if (whole !== undefined) return text.replace(core, whole);
  for (const sep of [", ", "; "]) {
    if (core.includes(sep))
      return core
        .split(sep)
        .map((x) => translateCore(x, depth) ?? x)
        .join(sep);
  }
  return text;
}

export function toEnglish(text) {
  if (typeof text !== "string") return text;
  const core = text.trim();
  if (!core) return text;
  const out = translateCore(core, 0);
  return out === undefined ? text : text.replace(core, out);
}

export function t(text) {
  if (lang === "tr" || typeof text !== "string") return text;
  const core = text.trim();
  if (!core) return text;
  const out = translateCore(core, 0);
  if (out === undefined) {
    if (/\p{L}/u.test(core) && !english.has(core)) missing.add(core);
    return text;
  }
  return text.replace(core, out);
}

const translated = new WeakSet();

function skip(el) {
  return !el || SKIP_TAGS.has(el.tagName) || Boolean(el.closest?.("[data-no-i18n]"));
}

function translateNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    if (translated.has(node) || skip(node.parentElement)) return;
    const next = t(node.nodeValue);
    translated.add(node);
    if (next !== node.nodeValue) node.nodeValue = next;
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.closest("[data-no-i18n]")) return;
  for (const a of ATTRS) {
    const v = node.getAttribute(a);
    if (v) {
      const next = t(v);
      if (next !== v) node.setAttribute(a, next);
    }
  }
  if (SKIP_TAGS.has(node.tagName)) return;
  for (const child of node.childNodes) translateNode(child);
}

let observer = null;

export function docLocale(docLang) {
  return docLang === "en" ? "en-GB" : "tr-TR";
}

export function translateDoc(el, docLang) {
  el.setAttribute("data-no-i18n", "");
  el.lang = docLang;
  if (docLang !== "en") return el;
  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const next = toEnglish(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.hasAttribute("data-doc-data") || SKIP_TAGS.has(node.tagName)) return;
    for (const a of ATTRS) {
      const v = node.getAttribute(a);
      if (v) node.setAttribute(a, toEnglish(v));
    }
    for (const child of node.childNodes) walk(child);
  };
  walk(el);
  return el;
}

export function setLang(next) {
  lang = next === "en" ? "en" : "tr";
  document.documentElement.lang = lang;
  try {
    localStorage.setItem(STORE_KEY, lang);
  } catch {}
  observer?.disconnect();
  observer = null;
  if (lang === "tr") return;
  translateNode(document.body);
  document.title = t(document.title);
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") {
        translated.delete(r.target);
        translateNode(r.target);
      } else if (r.type === "attributes") translateNode(r.target);
      else for (const n of r.addedNodes) translateNode(n);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

export function rememberedLang() {
  try {
    return localStorage.getItem(STORE_KEY) === "en" ? "en" : "tr";
  } catch {
    return "tr";
  }
}
