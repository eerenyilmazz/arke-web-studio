export const LEGAL_REVISION = "2026-11";
const MAX_DELIVERY_DAYS = 30;
const MIN_RETURN_DAYS = 14;

const MARKETS = { TR: "tr", GB: "uk", IE: "eu", US: "us" };

const DOCS = {
  tr: [
    { id: "on-bilgilendirme", title: "Ön Bilgilendirme Formu", perOrder: true, accept: true },
    { id: "mesafeli-satis", title: "Mesafeli Satış Sözleşmesi", perOrder: true, accept: true },
    { id: "cayma-iade", title: "Cayma Hakkı ve İade", perOrder: false, accept: false },
  ],
  uk: [
    { id: "terms", title: "Terms of sale", perOrder: true, accept: true },
    { id: "returns", title: "Cancellations and returns", perOrder: false, accept: false },
  ],
  eu: [
    { id: "terms", title: "Terms of sale", perOrder: true, accept: true },
    { id: "returns", title: "Withdrawal and returns", perOrder: false, accept: false },
  ],
  us: [{ id: "returns", title: "Returns and refunds", perOrder: false, accept: false }],
};

const NEEDS = {
  tr: ["companyName", "address", "email", "phone", "registration", "returnAddress", "deliveryDays"],
  uk: ["address", "email", "returnAddress", "returnShipping", "deliveryDays"],
  eu: ["address", "email", "returnAddress", "returnShipping", "deliveryDays"],
  us: ["email", "returnShipping", "returnAddress"],
};

const LANG = { tr: "tr", uk: "en-GB", eu: "en-IE", us: "en-US" };

function parse(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

const str = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const days = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);

export function sellerOf(env) {
  const s = parse(env.ARKE_SELLER);
  if (!s) return null;
  return {
    name: str(s.name, 160),
    companyName: str(s.companyName, 160),
    companyNumber: str(s.companyNumber, 40),
    vatNumber: str(s.vatNumber, 40),
    address: str(s.address),
    email: str(s.email, 160),
    phone: str(s.phone, 40),
    country: str(s.country, 2).toUpperCase(),
    returnDays: days(s.returnDays, MIN_RETURN_DAYS, 365) ?? MIN_RETURN_DAYS,
    returnAddress: str(s.returnAddress),
    returnShipping: s.returnShipping === "seller" || s.returnShipping === "buyer" ? s.returnShipping : "",
    returnCarrier: str(s.returnCarrier, 80),
    deliveryDays: days(s.deliveryDays, 1, MAX_DELIVERY_DAYS),
    domestic: s.shipTo === "domestic",
  };
}

function hasFact(seller, key) {
  if (key === "registration") return Boolean(seller.companyNumber || seller.vatNumber);
  if (key === "deliveryDays") return seller.deliveryDays !== null;
  return Boolean(seller[key]);
}

function fnv(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function legalSetup(env) {
  const seller = sellerOf(env);
  const country = seller?.country || (typeof env.ARKE_LOCALE === "string" ? env.ARKE_LOCALE.split("-")[1]?.toUpperCase() : "") || "";
  const market = MARKETS[country] ?? null;
  if (!market) return { market: null, country, supported: false, ready: false, missing: ["market"], documents: [], version: null, seller };
  const missing = seller ? NEEDS[market].filter((k) => !hasFact(seller, k)) : ["seller"];
  const ready = missing.length === 0;
  return {
    market,
    country,
    supported: true,
    ready,
    missing,
    lang: LANG[market],
    documents: DOCS[market],
    version: ready ? `${market}-${LEGAL_REVISION}-${fnv(JSON.stringify(seller))}` : null,
    seller,
  };
}

export const needsAcceptance = (setup) => setup.documents.some((d) => d.accept);

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

function moneyIn(lang, currency) {
  try {
    const f = new Intl.NumberFormat(lang, { style: "currency", currency });
    return (minor) => f.format(minor / 100);
  } catch {
    return (minor) => `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

function dateIn(lang, iso) {
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: "long" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

const addressText = (a) =>
  [a?.line1, a?.line2, [a?.postcode, a?.city].filter(Boolean).join(" "), a?.region, a?.country].filter(Boolean).join(", ");

const list = (items) => ({ list: items });
const section = (heading, ...items) => ({ heading, items: items.flat().filter((i) => i !== null && i !== undefined && i !== "") });

function trSeller(s) {
  return [
    `Unvan: ${s.companyName || s.name}`,
    s.companyName && s.name && s.companyName !== s.name ? `Mağaza adı: ${s.name}` : null,
    `Adres: ${s.address}`,
    `Telefon: ${s.phone}`,
    `E-posta: ${s.email}`,
    s.companyNumber ? `MERSİS numarası: ${s.companyNumber}` : null,
    s.vatNumber ? `Vergi numarası: ${s.vatNumber}` : null,
  ].filter(Boolean);
}

function enSeller(s) {
  return [
    s.companyName && s.companyName !== s.name ? `${s.name} is a trading name of ${s.companyName}.` : `Seller: ${s.companyName || s.name}`,
    s.companyNumber ? `Company number: ${s.companyNumber}` : null,
    s.address ? `Address: ${s.address}` : null,
    `Email: ${s.email}`,
    s.phone ? `Phone: ${s.phone}` : null,
    s.vatNumber ? `VAT number: ${s.vatNumber}` : null,
  ].filter(Boolean);
}

function orderLines(order, money, words) {
  if (!order) return [words.filled];
  return [
    list(order.lines.map((l) => `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""} × ${l.qty}: ${money(l.lineTotal)}`)),
    `${words.subtotal}: ${money(order.subtotal)}`,
    `${words.delivery}: ${money(order.delivery)}`,
    `${words.total}: ${money(order.total)}`,
  ];
}

const TR_EXCEPTIONS = [
  "ALICI'nın istekleri veya kişisel ihtiyaçları doğrultusunda hazırlanan ürünler",
  "Çabuk bozulabilen veya son kullanma tarihi geçebilecek ürünler",
  "Tesliminden sonra ambalajı, bandı, mührü veya paketi açılmış olup iadesi sağlık ve hijyen açısından uygun olmayan ürünler",
  "Tesliminden sonra başka ürünlerle karışan ve doğası gereği ayrıştırılması mümkün olmayan ürünler",
  "Ambalajı, bandı, mührü veya paketi açılmış kitap, dijital içerik ve bilgisayar sarf malzemeleri",
  "Abonelik kapsamında sağlananlar dışında gazete ve dergi gibi süreli yayınlar",
];

function trWithdrawal(s) {
  return [
    section(
      "Cayma hakkı",
      `ALICI, hiçbir gerekçe göstermeden ve cezai şart ödemeden, ürünün kendisine veya gösterdiği kişiye teslim edildiği günden itibaren ${s.returnDays} gün içinde sözleşmeden cayabilir. Birden fazla ürün ayrı ayrı teslim edilirse süre, son ürünün teslim edildiği gün başlar.`,
      `Cayma hakkını kullanmak için bu süre içinde ${s.email} adresine e-posta göndererek veya ${s.address} adresine yazılı olarak açık bir bildirimde bulunmak yeterlidir.`,
      `ALICI, cayma bildiriminden itibaren 10 gün içinde ürünü ${s.returnAddress} adresine geri gönderir.`,
      s.returnCarrier
        ? `Ürünü ${s.returnCarrier} aracılığıyla geri gönderdiğinizde iade masrafı SATICI'ya aittir.`
        : "İade masrafı SATICI'ya aittir.",
      "SATICI, cayma bildiriminin kendisine ulaştığı tarihten itibaren en geç 14 gün içinde, teslimat masrafı dahil tahsil ettiği tüm ödemeleri, ödemede kullanılan yöntemle ve ALICI'ya hiçbir masraf yüklemeden iade eder.",
      "ALICI, cayma süresi içinde ürünü olağan kullanımı dışında kullanması nedeniyle oluşan değişiklik ve bozulmalardan sorumludur.",
    ),
    section("Cayma hakkının kullanılamadığı durumlar", list(TR_EXCEPTIONS)),
  ];
}

function trDispute() {
  return section(
    "Şikâyet ve uyuşmazlıklar",
    "Şikâyetlerinizi yukarıdaki iletişim bilgilerinden iletebilirsiniz.",
    "Uyuşmazlıklarda, Ticaret Bakanlığınca her yıl belirlenen parasal sınırlar dahilinde ALICI'nın yerleşim yerindeki veya işlemin yapıldığı yerdeki Tüketici Hakem Heyetine ya da Tüketici Mahkemesine başvurulabilir.",
  );
}

const TR_WORDS = { filled: "Sipariş sırasında sepetteki ürünler ve tutarlarla doldurulur.", subtotal: "Ara toplam", delivery: "Teslimat ücreti", total: "Vergiler dahil toplam" };

function trBuyer(order) {
  if (!order) return ["Sipariş sırasında ALICI'nın bildirdiği bilgilerle doldurulur."];
  return [`Ad soyad: ${order.buyer.name}`, `Adres: ${addressText(order.buyer.address)}`, `Telefon: ${order.buyer.phone}`, `E-posta: ${order.buyer.email}`];
}

function trDelivery(s, order) {
  return section(
    "Ödeme ve teslimat",
    "Ödeme, sipariş sırasında ödeme hizmet sağlayıcısının güvenli sayfasında alınır; kart bilgileri SATICI'ya ulaşmaz.",
    `Ürünler, siparişin onaylanmasından itibaren en geç ${s.deliveryDays} gün içinde ALICI'nın bildirdiği teslimat adresine gönderilir. Bu süre 30 günü geçemez.`,
    "Teslimat ücreti, varsa, sipariş özetinde ürün bedelinden ayrı olarak gösterilir ve ALICI'dan sipariş tutarıyla birlikte alınır.",
    s.domestic ? "SATICI yalnızca Türkiye içindeki adreslere teslimat yapar." : null,
    order ? `Teslimat adresi: ${addressText(order.buyer.address)}` : null,
  );
}

const TR = {
  "on-bilgilendirme": (s, order, money, date) => [
    section("Satıcı bilgileri", trSeller(s)),
    section("Alıcı bilgileri", trBuyer(order)),
    section("Ürünler ve fiyat", orderLines(order, money, TR_WORDS)),
    trDelivery(s, order),
    ...trWithdrawal(s),
    trDispute(),
    section("Kişisel veriler", "Kişisel verileriniz KVKK Aydınlatma Metni'nde açıklandığı şekilde işlenir."),
    section("", `Bu form, sipariş verilmeden önce ALICI'ya sunulmuştur.${order ? ` Tarih: ${date}` : ""}`),
  ],
  "mesafeli-satis": (s, order, money, date) => [
    section("Madde 1: Taraflar", "SATICI:", list(trSeller(s)), "ALICI:", list(trBuyer(order))),
    section(
      "Madde 2: Konu",
      "Bu sözleşme, ALICI'nın SATICI'ya ait internet sitesinden elektronik ortamda sipariş verdiği, aşağıda nitelikleri ve satış fiyatı belirtilen ürünlerin satışı ve teslimi ile ilgili olarak, 6502 sayılı Tüketicinin Korunması Hakkında Kanun ve Mesafeli Sözleşmeler Yönetmeliği uyarınca tarafların hak ve yükümlülüklerini düzenler.",
    ),
    section("Madde 3: Ürünler ve fiyat", orderLines(order, money, TR_WORDS)),
    { ...trDelivery(s, order), heading: "Madde 4: Ödeme ve teslimat" },
    ...trWithdrawal(s).map((x, i) => ({ ...x, heading: `Madde ${5 + i}: ${x.heading}` })),
    section(
      "Madde 7: Genel hükümler",
      "SATICI, ürünü sağlam, eksiksiz ve siparişte belirtilen niteliklere uygun olarak teslim eder.",
      "Ürünün teslimi imkânsızlaşırsa SATICI bunu öğrendiği tarihten itibaren 3 gün içinde ALICI'ya bildirir ve tahsil ettiği tutarı en geç 14 gün içinde iade eder.",
      "Teslim edilen ürün ayıplıysa ALICI, 6502 sayılı Kanun'da sayılan seçimlik haklarını kullanabilir.",
    ),
    { ...trDispute(), heading: "Madde 8: Uyuşmazlıklar" },
    section(
      "Madde 9: Yürürlük",
      `ALICI, sipariş vermeden önce Ön Bilgilendirme Formu'nu okuduğunu ve bu sözleşmeyi elektronik ortamda onayladığını kabul eder. Sözleşme, siparişin verildiği tarihte${order ? ` (${date})` : ""} yürürlüğe girer. Sözleşmenin bir örneğine sipariş onayı e-postasındaki bağlantıdan her zaman ulaşılabilir.`,
    ),
  ],
  "cayma-iade": (s) => [
    section("Satıcı bilgileri", trSeller(s)),
    section(
      "Teslimat",
      `Siparişler, onaylandıktan sonra en geç ${s.deliveryDays} gün içinde kargoya verilir ve bildirdiğiniz adrese teslim edilir.`,
      s.domestic ? "Yalnızca Türkiye içindeki adreslere gönderim yapılır." : null,
    ),
    ...trWithdrawal(s),
    section(
      "Ayıplı ürün",
      "Teslim aldığınız ürün hasarlı, eksik veya siparişinizden farklıysa bize hemen bildirin. 6502 sayılı Kanun'daki haklarınız (ücretsiz onarım, değişim, bedel indirimi veya iade) cayma hakkınızdan ayrıdır ve saklıdır.",
    ),
    trDispute(),
  ],
};

function enCancel(s, eu) {
  const verb = eu ? "withdraw from" : "cancel";
  const noun = eu ? "withdrawal" : "cancellation";
  const longer = s.returnDays > MIN_RETURN_DAYS;
  return [
    section(
      eu ? "Your right of withdrawal" : "Your right to cancel",
      `You can ${verb} your order within ${s.returnDays} days without giving a reason. The ${noun} period ends ${s.returnDays} days after the day you, or someone you name, receive the goods; for an order delivered in several parts, after the day you receive the last part.${longer ? ` This is longer than the 14 days the law requires.` : ""}`,
      `To ${verb === "cancel" ? "cancel" : "withdraw"}, tell us clearly before the period ends, by email to ${s.email}${s.address ? ` or by post to ${s.address}` : ""}. You can use the model ${noun} form on our returns page, but you do not have to.`,
    ),
    section(
      "Returns and refunds",
      `Send the goods back to ${s.returnAddress} within 14 days of telling us.`,
      s.returnShipping === "seller" ? "We pay the cost of returning the goods." : "You pay the direct cost of returning the goods.",
      "We refund everything you paid, including standard delivery, within 14 days of the day we receive the goods back or you show proof that you sent them, whichever is earlier. We use the payment method you used, at no cost to you.",
      "You are only responsible for any loss in value caused by handling the goods more than needed to see what they are and how they work.",
    ),
    section(
      `When the right of ${noun} does not apply`,
      list([
        "Goods made to your specifications or clearly personalised",
        "Goods that can go off or expire quickly",
        "Sealed goods not suitable for return for health or hygiene reasons once unsealed",
        "Sealed audio, video or software once unsealed",
        "Goods that are inseparably mixed with other items after delivery",
      ]),
    ),
  ];
}

function enRights(eu) {
  return section(
    "Your legal rights",
    eu
      ? "Under consumer law the goods must conform to the contract: as described, fit for purpose and of satisfactory quality. If they do not, you are entitled to a repair, a replacement, a price reduction or a refund. This is separate from your right of withdrawal."
      : "Under the Consumer Rights Act 2015 the goods must be as described, fit for purpose and of satisfactory quality. If they are faulty you may be entitled to a repair, a replacement or a refund. This is separate from your right to cancel.",
    "Nothing in these terms affects your statutory rights.",
  );
}

const EN_WORDS = { filled: "Filled in with the items and prices in your order when you place it.", subtotal: "Subtotal", delivery: "Delivery", total: "Total" };

function enModelForm(s, eu) {
  const noun = eu ? "withdraw from" : "cancel";
  return section(
    eu ? "Model withdrawal form" : "Model cancellation form",
    "Complete and return this form only if you wish to cancel the contract.",
    list([
      `To: ${s.companyName || s.name}${s.address ? `, ${s.address}` : ""}, ${s.email}`,
      `I/We hereby give notice that I/We ${noun} my/our contract of sale of the following goods:`,
      "Ordered on / received on:",
      "Name of consumer(s):",
      "Address of consumer(s):",
      "Signature of consumer(s) (only if this form is sent on paper):",
      "Date:",
    ]),
  );
}

const EN = (eu) => ({
  terms: (s, order, money, date) => [
    section("Who we are", enSeller(s)),
    section("Your order", orderLines(order, money, EN_WORDS), s.vatNumber ? "Prices include VAT." : null),
    section(
      "Payment and delivery",
      "You pay when you place the order, on the secure page of our payment provider; your card details never reach us.",
      `We send your order within ${s.deliveryDays} days of confirming it${order ? `, to ${addressText(order.buyer.address)}` : ""}. If we cannot deliver within 30 days, we will tell you and you can cancel for a full refund.`,
      "Any delivery charge is shown separately in your order summary and paid with the order.",
      s.domestic ? "We deliver only to addresses in this country." : null,
    ),
    ...enCancel(s, eu),
    enRights(eu),
    section("Questions and complaints", `Write to ${s.email}${s.phone ? ` or call ${s.phone}` : ""}.`),
    section("", `These terms were shown to you before you placed the order${order ? ` on ${date}` : ""}. A copy is linked from your order confirmation email.`),
  ],
  returns: (s) => [section("Who we are", enSeller(s)), ...enCancel(s, eu), enRights(eu), enModelForm(s, eu)],
});

const US = {
  returns: (s) => [
    section(
      "Returns",
      `You can return items within ${s.returnDays} days of delivery for a full refund. Send them to ${s.returnAddress} and let us know at ${s.email}.`,
      s.returnShipping === "seller" ? "We pay for return shipping." : "You pay for return shipping, unless the item arrived damaged or was not what you ordered.",
      "Personalized items and items that can spoil cannot be returned unless they arrive damaged.",
    ),
    section("Refunds", "We refund the price, taxes and original shipping to the payment method you used, within 10 business days of receiving the return."),
    section("Damaged or wrong items", `If something arrives damaged or is not what you ordered, write to ${s.email} and we will put it right at no cost to you.`),
  ],
};

const BUILDERS = { tr: TR, uk: EN(false), eu: EN(true), us: US };

function itemHtml(item) {
  if (typeof item === "string") return `<p>${escapeHtml(item)}</p>`;
  return `<ul>${item.list.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>`;
}

export function renderDocument(setup, id, order = null) {
  const doc = setup.documents.find((d) => d.id === id);
  if (!doc || !setup.ready) return null;
  const money = moneyIn(setup.lang, order?.currency ?? "TRY");
  const date = order ? dateIn(setup.lang, order.date) : "";
  const sections = BUILDERS[setup.market][id](setup.seller, doc.perOrder ? order : null, money, date);
  const body = sections
    .map((s) => `<section>${s.heading ? `<h2>${escapeHtml(s.heading)}</h2>` : ""}${s.items.map(itemHtml).join("")}</section>`)
    .join("");
  return {
    id,
    title: doc.title,
    version: setup.version,
    html: `<article class="arke-legal" lang="${setup.lang}" data-version="${escapeHtml(setup.version)}"><h1>${escapeHtml(doc.title)}</h1>${body}</article>`,
  };
}
