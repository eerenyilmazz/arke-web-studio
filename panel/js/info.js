// The Müşteri Bilgileri tab: links, missing facts, texts, files and questionnaires.
import { appPartsCard } from "./app-parts.js";
import { MISSING_TR, tabBuild } from "./build-tab.js";
import { businessForm } from "./business.js";
import { api, copyButton, guarded, h, isBusy, LANG_NAMES, state, toast } from "./core.js";
import { runAgent } from "./jobs.js";
import { uploadCard } from "./media.js";
import { portalCard } from "./portal.js";
import { tabPublish } from "./publish-tab.js";

// ---------------------------------------------------------------- tab: information

/** What the agent knows: the texts on the site, the answers and files, and the optional questionnaire. */
export async function tabInfo(body, d) {
  // Sections one at a time, chosen from a row of tabs (no long scrolling page). The last one opened is remembered.
  const sections = [];
  const section = (key, title, sub) => {
    const el = h(
      "section",
      { class: "info-section", "data-key": key },
      h("div", { class: "info-head" }, h("h2", { text: title }), sub && h("p", { class: "muted small", text: sub })),
    );
    sections.push({ key, title, el });
    return el;
  };
  section("is", "İş Takibi", "Teklif, ödeme ve teslim tarihi. Yalnızca panelde tutulur; siteye ve asistana iletilmez.").append(businessForm(d));
  section("linkler", "Müşteri Linkleri", "Müşteriye form ya da önizleme linki gönderin; gelen bilgiler, yorumlar ve onay burada görünür.").append(
    portalCard(d),
  );
  const appCard = await appPartsCard(d.status.slug);
  if (appCard) section("yonetim", "Yönetim Ekranı", "Katalog ve gelen mesajlar için müşterinin kendi ekranı.").append(appCard);
  if (d.status.openQuestions.length) {
    const miss = section("eksik", "Eksik Bilgiler", "Yanıtları Düzenleme sekmesindeki bilgi alanına yapıştırınız.");
    miss.append(h("ul", { class: "missing" }, ...d.status.openQuestions.map((q) => h("li", { title: q.text, text: MISSING_TR[q.id] || q.text }))));
  }
  tabContent(section("metinler", "Metinler", "Değiştirmek için Düzenleme → Metin formunu kullanınız."), d);
  section("gorseller", "Logo ve Görseller", 'Yüklenen dosyalar siteye eklenir; logoyu seçmek için "Logo olarak kullan"ı kullanınız.').append(
    uploadCard(d.status.slug, d.inbox, d.assets, d.logo),
  );
  const pub = section("yayin", "Onay ve Yayın", "Onay kodu yalnızca paneli başlattığınız terminalde görünür.");
  tabPublish(pub, d);
  tabBuild(pub, d);
  const forms = section("form", "Soru Formu", "Müşteriye soru formu göndermek ya da formu soru soru girmek (isteğe bağlı).");
  tabQuestions(forms, d, { compact: true });
  await tabAnswers(forms, d, { compact: true });

  const nav = h("div", { class: "seg info-tabs", role: "tablist", "aria-label": "Müşteri bilgileri bölümleri" });
  const show = (key) => {
    const pick = sections.some((x) => x.key === key) ? key : sections[0].key;
    for (const x of sections) x.el.hidden = x.key !== pick;
    for (const b of nav.children) b.setAttribute("aria-selected", String(b.dataset.key === pick));
    try {
      localStorage.setItem(INFO_TAB_KEY, pick);
    } catch {
      /* private window */
    }
  };
  nav.append(
    ...sections.map((x) => h("button", { type: "button", role: "tab", "data-key": x.key, id: `info-tab-${x.key}`, onclick: () => show(x.key) }, x.title)),
  );
  body.append(nav, ...sections.map((x) => x.el));
  let first = "";
  try {
    first = localStorage.getItem(INFO_TAB_KEY) || "";
  } catch {
    /* private window */
  }
  // Without a remembered choice: publishing when the site waits for approval or is live, else the business details.
  const atPublishing =
    ["awaiting-visual-approval", "awaiting-production-approval", "ready-to-deploy", "live"].includes(d.status.stage) ||
    (d.status.stage === "awaiting-content-approval" && Boolean(d.status.lastBuild?.passed));
  if (!first) first = atPublishing ? "yayin" : "is";
  show(first);
}
const INFO_TAB_KEY = "arke-info-tab";

// ---------------------------------------------------------------- tab: questions

export function tabQuestions(body, d, { compact = false } = {}) {
  const slug = d.status.slug;
  const replyBy = h("input", { type: "text", id: "reply-by", maxlength: 40, placeholder: "ör. Friday 24 October" });
  const out = h("div");
  const make = async (round) => {
    const q = await guarded(() => api("POST", `/api/clients/${slug}/questionnaire/${round}`, { replyBy: replyBy.value.trim() || undefined }));
    if (!q) return;
    out.replaceChildren(h("div", { class: "copybox" }, h("pre", { text: q.plainText }), copyButton(q.plainText)));
    toast(`${round}. tur formu hazır. Metni kopyalayıp müşteriye gönderin.`);
  };
  body.append(
    h(
      "section",
      { class: "card stack" },
      h("h2", { text: "Müşteriye gidecek soru formu" }),
      h("p", {
        class: "muted",
        text: "1. tur: 10 temel soru. 2. tur: sadece eksik kalanlar, sektöre özel sorular ve 'ileride ilginizi çekebilir' listesi. Form müşterinin dilindedir (site dili); müşteriye siz gönderirsiniz.",
      }),
      h("label", { for: "reply-by" }, "Son cevap tarihi (isteğe bağlı)", replyBy),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn btn-primary", type: "button", onclick: () => make(1) }, "1. tur formunu oluştur"),
        h("button", { class: "btn", type: "button", onclick: () => make(2) }, "2. tur formunu oluştur"),
      ),
      out,
    ),
  );
  if (!compact && d.status.openQuestions.length) {
    body.append(
      h(
        "section",
        { class: "card" },
        h("h2", { text: "Hâlâ açık sorular" }),
        h("ul", { style: "margin:0;padding-inline-start:1.2rem" }, ...d.status.openQuestions.map((q) => h("li", { text: `${q.text} (${q.round}. tur)` }))),
      ),
    );
  }
}

// ---------------------------------------------------------------- tab: answers

export async function tabAnswers(body, d, { compact = false } = {}) {
  const slug = d.status.slug;
  const round = d.questionnaires.includes(2) ? 2 : 1;
  const q = await guarded(() => api("GET", `/api/clients/${slug}/questionnaire/${round}`));
  if (!q) return;
  const draft = (state.drafts[slug] ||= { answers: {}, extras: {}, later: new Set(), freeText: "" });
  const area = (id, value, onInput, rows = 2) => {
    const ta = h("textarea", { id, rows, class: "field" });
    ta.value = value || "";
    ta.addEventListener("input", () => onInput(ta.value));
    return ta;
  };
  const qs = q.questions.map((item) =>
    h(
      "div",
      { class: "q" },
      h(
        "label",
        { for: `a-${item.id}` },
        h("span", { "data-no-i18n": "" }, item.text),
        item.required ? h("span", { class: "req", text: "gerekli" }) : null,
        item.example || item.hint
          ? h("span", { class: "help", text: [item.example && `Örnek: ${item.example}`, item.hint].filter(Boolean).join(" · ") })
          : null,
        item.choices ? h("span", { class: "help", text: `Seçenekler: ${item.choices.join(" / ")}` }) : null,
      ),
      area(`a-${item.id}`, draft.answers[item.id], (v) => (draft.answers[item.id] = v)),
    ),
  );
  const extras = q.extras.map((text, i) =>
    h(
      "div",
      { class: "q" },
      h("label", { for: `x-${i}` }, text),
      area(`x-${i}`, draft.extras[i], (v) => (draft.extras[i] = v)),
    ),
  );
  const later = q.later.map((l) => {
    const cb = h("input", { type: "checkbox", value: l.id, checked: draft.later.has(l.id) });
    cb.addEventListener("change", () => (cb.checked ? draft.later.add(l.id) : draft.later.delete(l.id)));
    return h("label", { class: "choice" }, cb, l.text);
  });
  const free = area("free", draft.freeText, (v) => (draft.freeText = v), 12);
  free.classList.add("big-paste");
  free.placeholder =
    "Müşterinin e-postasını, WhatsApp mesajını ya da kendi notlarını olduğu gibi yapıştır. Sıra, dil ve biçim önemli değil.\n\nÖr: Kuaför, adı Bella Hair. Kadın kesim 35£, boya 60£'dan başlıyor. Tel 07700 900123, Kingston'da. Renkleri pembe-gri olsun. Instagram @bellahair";

  // DOM append() writes null as the text "null"; an empty string adds nothing visible.
  body.append(
    compact
      ? ""
      : h(
          "section",
          { class: "card stack" },
          h("h2", { text: "Bilgileri yapıştır, agent dağıtsın" }),
          h("p", {
            class: "muted small",
            text: "Agent her bilgiyi doğru alana kendisi yerleştirir, siteye girecek metinleri sitenin dilinde yazar. Eksik kalanları uydurmaz; 2. tur formuna ekler.",
          }),
          h("label", { for: "free", class: "sr-only" }, "Müşteri bilgileri"),
          free,
        ),
    compact ? "" : uploadCard(slug, d.inbox, d.assets, d.logo),
    h(
      "details",
      { class: "card" },
      h("summary", { style: "cursor:pointer;font-weight:600" }, `Soru soru gir (isteğe bağlı) · ${round}. tur, ${q.questions.length} soru`),
      h("p", {
        class: "muted small",
        style: "margin-top:0.6rem",
        text: "Müşteri formu soru soru cevapladıysa kullan. Boş bıraktıkların atlanır; 'please suggest' dediyse aynen yaz.",
      }),
      ...qs,
      extras.length > 0 ? h("h3", { text: "Sektöre özel", style: "margin-top:1rem" }) : null,
      ...extras,
      later.length > 0 ? h("fieldset", { style: "margin-top:1rem" }, h("legend", { text: "İleride ilgilenebilecekleri" }), ...later) : null,
    ),
    h(
      "section",
      { class: "card row" },
      h(
        "button",
        {
          class: "btn btn-primary btn-lg",
          type: "button",
          disabled: isBusy(),
          onclick: () =>
            runAgent(slug, "answers", {
              answers: draft.answers,
              extras: q.extras.map((question, i) => ({ question, answer: draft.extras[i] || "" })),
              later: [...draft.later],
              freeText: draft.freeText,
            }),
        },
        "Agent'a işlet",
      ),
      h("span", { class: "muted small", text: "Agent sadece fabrika araçlarını kullanır; dosya düzenleyemez, komut çalıştıramaz, yayın yapamaz." }),
    ),
  );
}

// ---------------------------------------------------------------- tab: content review

export function tabContent(body, d) {
  const section = h("section", { class: "card content-view stack" });
  for (const [locale, c] of Object.entries(d.content)) {
    if (!c) {
      section.append(h("p", { class: "muted", text: `${LANG_NAMES[locale] || locale}: henüz metin yok.` }));
      continue;
    }
    const rows = [
      ["Slogan", c.tagline],
      ["Hero başlık", c.hero?.title],
      ["Hero alt metin", c.hero?.subtitle],
      ["Buton", c.hero?.ctaLabel],
      ["Hakkımızda", c.about ? `${c.about.title}\n${c.about.body}` : ""],
      ["Hizmetler", (c.services || []).map((s) => `• ${s.title}${s.price ? ` (${s.price})` : ""}: ${s.description}`).join("\n")],
      ["Yorumlar", (c.testimonials || []).map((t) => `“${t.quote}” ${t.author}`).join("\n")],
      ["SSS", (c.faq || []).map((f) => `${f.question}\n  ${f.answer}`).join("\n")],
      ["İletişim", c.contact ? `${c.contact.title}\n${c.contact.intro}` : ""],
      ["SEO", c.seo?.home ? `${c.seo.home.title}\n${c.seo.home.description}` : ""],
    ].filter(([, v]) => v);
    section.append(
      h("h3", { text: LANG_NAMES[locale] || locale }),
      h("dl", {}, ...rows.flatMap(([k, v]) => [h("dt", { text: k }), h("dd", { text: v, "data-no-i18n": "" })])),
    );
  }
  body.append(section);
}
