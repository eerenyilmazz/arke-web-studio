// The build tab and the quality report in plain Turkish (also used on the client page).
import { h, isBusy, time } from "./core.js";
import { runAgent, runTask } from "./jobs.js";

// ---------------------------------------------------------------- tab: build

export function tabBuild(body, d) {
  const slug = d.status.slug;
  const b = d.status.lastBuild;
  const busy = isBusy();
  body.append(
    h(
      "section",
      { class: "card stack" },
      h("h2", { text: "Kalite kontrolü" }),
      h("p", {
        class: "muted",
        text: b ? `Son oluşturma: ${time(b.at)} · ${b.passed ? "kontroller geçti" : "bazı kontroller geçmedi"}` : "Site henüz oluşturulmadı.",
      }),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn", type: "button", disabled: busy, onclick: () => runTask(slug, "build", {}) }, "Siteyi yeniden oluştur"),
        h("button", { class: "btn", type: "button", disabled: busy, onclick: () => runAgent(slug, "fix-build", {}) }, "Hataları agent düzeltsin"),
      ),
    ),
  );
  if (d.qualityReport) body.append(qualityTable(d.qualityReport));
  body.append(
    h(
      "details",
      { class: "card advanced" },
      h("summary", { text: "Onaylamadan önce bakılacaklar" }),
      h(
        "ul",
        { style: "margin:0;padding-inline-start:1.2rem" },
        ...[
          "5 saniyede işletmenin ne yaptığı ve sonra ne yapılacağı anlaşılıyor.",
          "Her sayfada tek net çağrı; iletişim en fazla bir dokunuş uzakta.",
          "Bölümler ne boş ne kalabalık; boşluklar tutarlı.",
          "Logo, renkler ve ton her sayfada aynı.",
          "Sektöre uygun hissettiriyor.",
          "Aynı şablondan başka bir siteyle yan yana belirgin şekilde farklı.",
          "Telefonda ve masaüstünde bakıldı; Lighthouse elle çalıştırıldı.",
        ].map((t) => h("li", { text: t })),
      ),
    ),
  );
}

/** Short Turkish names for the open questions (the questions themselves are written for the client, in English). */
export const MISSING_TR = {
  "business-name": "İşletmenin tam adı",
  services: "Hizmetler / ürünler (3–8 tane, fiyatlarıyla)",
  audience: "Hedef müşteri ve bölge",
  logo: "Logo (yoksa yazı logo yapılır)",
  "brand-colours": "Marka renkleri (yoksa agent seçer)",
  tone: "Sitenin havası (samimi, premium…)",
  pages: "Hangi sayfalar olsun",
  "contact-details": "E-posta, telefon, adres, saatler",
  whatsapp: "WhatsApp numarası",
  languages: "Ek dil",
  about: "Hikâye: nasıl başladı, farkı ne",
  photos: "Fotoğraflar",
  "testimonials-faq": "Müşteri yorumları ve sık sorulanlar",
  "form-recipient": "Form mesajlarının gideceği e-posta",
  "maps-booking": "Google Maps / online randevu linki",
  social: "Sosyal medya linkleri",
  domain: "Alan adı",
  legal: "Şirket bilgileri (unvan, numara, adres)",
  "style-references": "Beğendiği / beğenmediği siteler",
  "ai-crawlers": "Yapay zekâ aramalarına açık mı",
  rights: "Logo ve fotoğraf kullanım izni",
  approver: "Siteyi kim onaylayacak",
};

/** Check names from the quality report, in plain Turkish for the panel. */
export const CHECK_NAMES = [
  [/^Config and content schema/, "Bilgiler eksiksiz"],
  [/^Contrast: body/, "Yazı okunurluğu"],
  [/^Contrast: button/, "Buton okunurluğu"],
  [/^Contrast: accent/, "Vurgu rengi okunurluğu"],
  [/^Referenced images/, "Görseller yerinde"],
  [/^Legal details/, "Yasal bilgiler"],
  [/^Locales have/, "Diller aynı içerikte"],
  [/^Contact form/, "İletişim formu"],
  [/^(Custom site build|Template build)/, "Site oluşturuldu"],
  [/^Build output/, "Sayfalar üretildi"],
  [/^HTML basics/, "Başlık, açıklama, alt metin"],
  [/^HTML warnings/, "Sayfa uyarıları"],
  [/^Custom code safety/, "Kod güvenliği"],
  [/^Brand identity/, "Marka kimliği"],
  [/^Fonts have lowercase/, "Yazı tipi"],
  [/^Impeccable/, "Tasarım kontrolü (Impeccable)"],
  [/^Inputs unchanged/, "Oluştururken değişiklik olmadı"],
  [/^Search and AI visibility/, "Arama ve yapay zekâ görünürlüğü"],
  [/^Image weight/, "Görsel boyutları"],
  [/^Legal pages for the market/, "Gizlilik ve yasal sayfalar"],
];

export function qualityTable(md) {
  const rows = md
    .split("\n")
    .filter((l) => l.startsWith("| ") && !l.startsWith("| Check") && !l.startsWith("| ---"))
    .map((l) => l.slice(2, -2).split(" | "));
  const cls = { PASS: "ok", FAIL: "bad", WARN: "warn", SKIP: "skip" };
  const names = { PASS: "geçti", FAIL: "kaldı", WARN: "uyarı", SKIP: "atlandı" };
  const tr = (n) => {
    for (const [re, t] of CHECK_NAMES) if (re.test(n)) return t;
    return n;
  };
  const counts = { PASS: 0, FAIL: 0, WARN: 0, SKIP: 0 };
  for (const [, r] of rows) counts[r] = (counts[r] || 0) + 1;
  const issues = rows.filter(([, r]) => r === "FAIL" || r === "WARN");
  return h(
    "section",
    { class: "card stack" },
    h(
      "div",
      { class: "row" },
      h("span", { class: "badge ok", text: `${counts.PASS} geçti` }),
      counts.WARN ? h("span", { class: "badge warn", text: `${counts.WARN} uyarı` }) : null,
      counts.FAIL ? h("span", { class: "badge bad", text: `${counts.FAIL} kaldı` }) : null,
    ),
    issues.length
      ? h(
          "ul",
          { class: "issues" },
          ...issues.map(([n, r, detail]) =>
            h(
              "li",
              {},
              h("span", { class: `badge ${cls[r]}`, text: names[r] }),
              h("strong", { text: tr(n) }),
              h("span", { class: "muted small", text: (detail || "").replace(/\\\|/g, "|") }),
            ),
          ),
        )
      : h("p", { class: "muted small", text: "Sorun yok." }),
    h(
      "details",
      {},
      h("summary", { class: "small", text: "Bütün kontroller" }),
      h(
        "div",
        { style: "overflow-x:auto" },
        h(
          "table",
          {},
          h("thead", {}, h("tr", {}, h("th", { text: "Kontrol" }), h("th", { text: "Sonuç" }), h("th", { text: "Ayrıntı" }))),
          h(
            "tbody",
            {},
            ...rows.map(([name, result, detail]) =>
              h(
                "tr",
                {},
                h("td", { text: tr(name) }),
                h("td", {}, h("span", { class: `badge ${cls[result] || "skip"}`, text: names[result] || result })),
                h("td", { text: (detail || "").replace(/\\\|/g, "|") }),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
