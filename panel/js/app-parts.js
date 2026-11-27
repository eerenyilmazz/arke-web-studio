import { api, guarded, h, toast } from "./core.js";

const PART_NAMES = {
  admin: "Yönetim ekranı",
  catalog: "Katalog",
  notifications: "Bildirimler",
  cart: "Sepet",
  payments: "Ödeme",
  calendar: "Takvim",
  "menu-qr": "QR menü",
  "legal-pages": "Yasal sayfalar",
};

function secretForm({ id, label, type, placeholder, hint, button, field, url, onSaved }) {
  const input = h("input", {
    id,
    type,
    autocomplete: type === "password" ? "new-password" : "off",
    spellcheck: "false",
    maxlength: 2000,
    placeholder,
    required: true,
  });
  const result = h("p", { class: "small", role: "status" });
  const save = h("button", { class: "btn btn-sm", type: "submit" }, button);
  return h(
    "form",
    {
      class: "stack",
      onsubmit: async (e) => {
        e.preventDefault();
        save.disabled = true;
        try {
          const r = await api("PUT", url, { [field]: input.value });
          input.value = "";
          result.className = "small ok-text";
          result.textContent = "Kaydedildi. Bir sonraki yayında siteye gönderilir.";
          onSaved(r);
        } catch (err) {
          result.className = "small err";
          result.textContent = err.message;
        } finally {
          save.disabled = false;
        }
      },
    },
    h("label", { for: id }, label, input),
    hint ? h("p", { class: "muted small", text: hint }) : document.createDocumentFragment(),
    h("div", { class: "row" }, save),
    result,
  );
}

const LAW_NAMES = { KVKK: "KVKK", UK_GDPR: "UK GDPR", GDPR: "GDPR", NONE: "Genel" };
const months = (days) => `${Math.round(days / 30.4)} ay`;

function privacyBox(p) {
  const rows = [
    ["Kural", LAW_NAMES[p.law] ?? p.law],
    ["Form mesajları", `${months(p.retentionDays.messages)} sonra otomatik silinir`],
    ["Kişinin talebi", `en geç ${p.requestDays} gün içinde yanıtlanır (yönetim ekranı → Kişisel veri)`],
    ["Veri bölgesi", p.jurisdiction === "eu" ? "Avrupa Birliği" : "Cloudflare varsayılanı"],
  ];
  return h(
    "div",
    { class: "privacy-box" },
    h("strong", { text: "Kişisel veri" }),
    h("dl", { class: "privacy-list" }, ...rows.flatMap(([k, v]) => [h("dt", { text: k }), h("dd", { text: v })])),
    h("p", {
      class: "muted small",
      text: "Pazara göre belirlenir. Veri bölgesi veritabanı ilk kurulurken seçilir, sonradan değiştirilemez. Gizlilik metni bu bilgilere göre yazılır; müşteri yayından önce okumalı.",
    }),
  );
}

const FACT_NAMES = {
  market: "Bu ülke için satış metinleri henüz yok (şimdilik Türkiye, Birleşik Krallık, İrlanda ve ABD)",
  companyName: "Şirket unvanı",
  address: "Şirket adresi",
  email: "E-posta",
  phone: "Telefon",
  registration: "MERSİS veya vergi numarası",
  returnAddress: "İade adresi",
  returnShipping: "İade kargo ücretini kim öder",
  deliveryDays: "Teslim süresi (gün)",
  shipping: "Kargo ücreti",
  shipTo: "Gönderim bölgesi (yurt içi / yurt dışı)",
};

function saleBox(sale) {
  return h(
    "div",
    { class: "privacy-box", id: "sale-terms" },
    h("strong", { text: "Satış metinleri ve işletmenin görevleri" }),
    sale.missing.length
      ? h(
          "div",
          {},
          h("p", { class: "small err", text: "Satış metinleri için eksik bilgiler (bunlar tamamlanmadan sitede sipariş alınmaz):" }),
          h("ul", { class: "small" }, ...sale.missing.map((m) => h("li", { text: FACT_NAMES[m.fact] ?? m.fact }))),
        )
      : h("p", { class: "small ok-text", text: "Satış metinleri için gereken bilgiler tamam." }),
    sale.duties.length
      ? h(
          "div",
          {},
          h("p", { class: "small", text: "Sitenin yapamayacağı, işletmenin kendisinin yapması gerekenler:" }),
          h("ul", { class: "small" }, ...sale.duties.map((d) => h("li", { text: d }))),
        )
      : document.createDocumentFragment(),
  );
}

const KEY_MODES = {
  test: { title: "Test anahtarları", hint: "Önizleme sitesi bunlarla çalışır; test ödemesi bunlarla yapılır, gerçek para çekilmez." },
  live: { title: "Canlı anahtarlar", hint: "Yalnızca canlı siteye gönderilir. Gerçek ödemeler bunlarla alınır." },
};

function keysForm(slug, provider, mode, saved, onSaved) {
  const inputs = provider.fields.map((f) =>
    h("input", { id: `pay-${mode}-${f.key}`, type: "password", autocomplete: "off", spellcheck: "false", maxlength: 500, required: true }),
  );
  const result = h("p", { class: "small", role: "status" });
  const save = h("button", { class: "btn btn-sm", type: "submit" }, saved ? "Anahtarları Değiştir" : "Anahtarları Kaydet");
  return h(
    "form",
    {
      class: "stack",
      id: `pay-keys-${mode}`,
      onsubmit: async (e) => {
        e.preventDefault();
        save.disabled = true;
        try {
          const keys = Object.fromEntries(provider.fields.map((f, i) => [f.key, inputs[i].value]));
          const r = await api("PUT", `/api/clients/${slug}/app/payment-keys`, { mode, keys });
          for (const i of inputs) i.value = "";
          toast(mode === "test" ? "Test anahtarları kaydedildi." : "Canlı anahtarlar kaydedildi.");
          onSaved(r);
        } catch (err) {
          result.className = "small err";
          result.textContent = err.message;
        } finally {
          save.disabled = false;
        }
      },
    },
    h(
      "div",
      { class: "row" },
      h("strong", { text: KEY_MODES[mode].title }),
      h("span", { class: `badge ${saved ? "ok" : "warn"}`, text: saved ? "kayıtlı" : "yok" }),
    ),
    h("p", { class: "muted small", text: KEY_MODES[mode].hint }),
    ...provider.fields.map((f, i) => h("label", { for: inputs[i].id }, f.label, inputs[i])),
    h("div", { class: "row" }, save),
    result,
  );
}

function paymentBox(slug, p, onSaved) {
  const box = h("div", { class: "privacy-box stack", id: "payment-setup" }, h("strong", { text: "Ödeme" }));
  if (!p.providers.length) {
    box.append(
      h("p", {
        class: "small",
        text: "Panelde henüz hazır bir ödeme firması bağlantısı yok. Müşterinin ödeme firması belli olunca bağlantısı eklenir; o zamana kadar önizlemede deneme ödeme sayfası çalışır, canlı site ödeme alamaz.",
      }),
    );
    return box;
  }
  const select = h(
    "select",
    { id: "pay-provider" },
    h("option", { value: "", text: "Seçiniz" }),
    ...p.providers.map((o) => h("option", { value: o.id, text: o.name, selected: o.id === p.provider })),
  );
  const result = h("p", { class: "small", role: "status" });
  box.append(
    h(
      "form",
      {
        class: "row",
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            onSaved(await api("PUT", `/api/clients/${slug}/app/payment-provider`, { provider: select.value }));
            toast("Ödeme firması kaydedildi.");
          } catch (err) {
            result.className = "small err";
            result.textContent = err.message;
          }
        },
      },
      h("label", { for: "pay-provider" }, "Ödeme firması", select),
      h("button", { class: "btn btn-sm", type: "submit" }, "Kaydet"),
    ),
    result,
    h("p", {
      class: "muted small",
      text: "Anahtarlar şifreli saklanır; bir daha gösterilmez ve agent göremez. Yalnızca yayın sırasında siteye gizli olarak gönderilir. Firma değişirse kayıtlı anahtarlar silinir.",
    }),
  );
  const chosen = p.providers.find((o) => o.id === p.provider);
  if (chosen) box.append(keysForm(slug, chosen, "test", p.keys.test, onSaved), keysForm(slug, chosen, "live", p.keys.live, onSaved));
  return box;
}

function appNextStep(st) {
  const text = st.missingSecrets.length
    ? "Bir yönetim parolası belirleyiniz. Müşteri yönetim ekranına bu parolayla girer; parola olmadan site yayınlanamaz."
    : st.sale?.missing?.length
      ? "Aşağıdaki eksik satış bilgilerini müşteriden alınız; bunlar tamamlanmadan sitede sipariş alınmaz."
      : null;
  return text ? h("p", { class: "next-step small" }, h("strong", { text: "Sıradaki adım: " }), text) : document.createDocumentFragment();
}

export async function appPartsCard(slug) {
  const v = await guarded(() => api("GET", `/api/clients/${slug}/app`));
  if (!v?.app) return null;
  const card = h("div", { class: "card stack", id: "app-parts" });
  const draw = (st) => {
    const state = (ok, yes, no) => h("span", { class: `badge ${ok ? "ok" : "warn"}`, text: ok ? yes : no });
    card.replaceChildren(
      h("p", {
        class: "muted small",
        text: "Site, müşterinin kendi yönetim ekranıyla gelir (site adresi/admin). Kayıtları ve gelen mesajları oradan yönetir.",
      }),
      appNextStep(st),
      h(
        "p",
        { class: "row" },
        ...st.parts.map((p) => h("span", { class: "chip", text: PART_NAMES[p] ?? p })),
        ...st.pendingParts.map((p) => h("span", { class: "chip muted", title: "Sonraki sürümlerde", text: `${PART_NAMES[p] ?? p} (yakında)` })),
      ),
      h("div", { class: "row" }, h("strong", { text: "Yönetim parolası" }), state(st.adminPassword, "tanımlı", "tanımlı değil")),
      secretForm({
        id: "app-admin-password",
        label: st.adminPassword ? "Yeni parola" : "Parola",
        type: "password",
        placeholder: "en az 10 karakter",
        hint: "Parolayı müşteriye güvenli bir yoldan iletin. Burada yalnızca şifrelenmiş özeti tutulur; parola bir daha gösterilmez.",
        button: st.adminPassword ? "Parolayı Değiştir" : "Parolayı Kaydet",
        field: "password",
        url: `/api/clients/${slug}/app/admin-password`,
        onSaved: (r) => {
          toast("Yönetim parolası kaydedildi.");
          draw(r);
        },
      }),
      h("div", { class: "row" }, h("strong", { text: "Bildirim adresi (isteğe bağlı)" }), state(st.notifyWebhook, "tanımlı", "yok")),
      secretForm({
        id: "app-notify-webhook",
        label: "Bildirim bağlantısı",
        type: "url",
        placeholder: "https://…",
        hint: "Yeni mesajlar ayrıca bu adrese gönderilir (Slack, Discord ya da bir Telegram aktarıcısı). Boş bırakılırsa mesajlar yalnızca yönetim ekranında görünür.",
        button: "Adresi Kaydet",
        field: "url",
        url: `/api/clients/${slug}/app/notify-webhook`,
        onSaved: (r) => {
          toast("Bildirim adresi kaydedildi.");
          draw(r);
        },
      }),
      st.admin
        ? h("p", {
            class: "muted small",
            text: `Yönetim ekranı ${st.admin.lang === "en" ? "İngilizce" : "Türkçe"} açılır; müşteri ekrandaki düğmeyle Türkçe ve İngilizce arasında geçebilir.`,
          })
        : document.createDocumentFragment(),
      st.payment ? paymentBox(slug, st.payment, draw) : document.createDocumentFragment(),
      st.privacy ? privacyBox(st.privacy) : document.createDocumentFragment(),
      st.sale ? saleBox(st.sale) : document.createDocumentFragment(),
      st.missingSecrets.length
        ? h("p", {
            class: "small err",
            text: `Yayın için eksik: ${st.missingSecrets.includes("ADMIN_PASSWORD_HASH") ? "yönetim parolası" : st.missingSecrets.join(", ")}.`,
          })
        : document.createDocumentFragment(),
    );
  };
  draw(v);
  return card;
}
