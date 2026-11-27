const WORDS = {
  tr: {
    hello: (name) => (name ? `Merhaba ${name},` : "Merhaba,"),
    confirmed: { subject: (n) => `Siparişiniz alındı (#${n})`, lead: "Ödemeniz alındı, siparişiniz hazırlanıyor." },
    shipped: { subject: (n) => `Siparişiniz kargoya verildi (#${n})`, lead: "Siparişiniz kargoya verildi." },
    cancelled: { subject: (n) => `Siparişiniz iptal edildi (#${n})`, lead: "Siparişiniz iptal edildi. Bu sipariş için sizden ödeme alınmadı." },
    refunded: {
      subject: (n) => `Siparişinizin ücreti iade edildi (#${n})`,
      lead: "Siparişinizin ücreti iade edildi. Tutarın hesabınıza geçmesi bankanıza göre birkaç gün sürebilir.",
    },
    "late-refund": {
      subject: (n) => `Ödemeniz iade edildi (#${n})`,
      lead: "Ödemeniz sipariş süresi dolduktan sonra ulaştı ve ürünler o sırada tükenmişti. Sipariş iptal edildi, ödemeniz iade edildi.",
    },
    "double-refund": {
      subject: (n) => `Fazla ödemeniz iade edildi (#${n})`,
      lead: "Bu sipariş için ikinci bir ödeme alındı. Siparişiniz geçerli, fazla ödeme iade edildi.",
    },
    "new-order": { subject: (n, total) => `Yeni sipariş #${n} · ${total}`, lead: "Yeni bir sipariş ödendi ve gönderilmeyi bekliyor." },
    order: "Sipariş",
    subtotal: "Ara toplam",
    delivery: "Teslimat",
    total: "Toplam",
    address: "Teslimat adresi",
    invoice: "Şirket adına fatura",
    buyer: "Alıcı",
    note: "Not",
    track: "Kargonuzu takip edin",
    view: "Siparişinizi görüntüleyin",
    admin: "Yönetim ekranında açın",
    reply: "Sorunuz olursa bu e-postayı yanıtlamanız yeterli.",
    documents: "Onayladığınız metinler",
  },
  en: {
    hello: (name) => (name ? `Hello ${name},` : "Hello,"),
    confirmed: { subject: (n) => `Order confirmed (#${n})`, lead: "We have your payment and are getting your order ready." },
    shipped: { subject: (n) => `Your order is on its way (#${n})`, lead: "Your order has been dispatched." },
    cancelled: { subject: (n) => `Your order was cancelled (#${n})`, lead: "Your order was cancelled. You have not been charged for it." },
    refunded: {
      subject: (n) => `Your order was refunded (#${n})`,
      lead: "Your order has been refunded. Depending on your bank, it can take a few days to reach your account.",
    },
    "late-refund": {
      subject: (n) => `Your payment was refunded (#${n})`,
      lead: "Your payment arrived after the order had timed out, and the items had sold out by then. The order was cancelled and your payment refunded.",
    },
    "double-refund": {
      subject: (n) => `Your extra payment was refunded (#${n})`,
      lead: "A second payment was taken for this order. Your order stands, and the extra payment has been refunded.",
    },
    "new-order": { subject: (n, total) => `New order #${n} · ${total}`, lead: "A new order has been paid and is waiting to be sent." },
    order: "Order",
    subtotal: "Subtotal",
    delivery: "Delivery",
    total: "Total",
    address: "Delivery address",
    invoice: "Company invoice",
    buyer: "Buyer",
    note: "Note",
    track: "Track your parcel",
    view: "View your order",
    admin: "Open in the admin screen",
    reply: "If you have a question, just reply to this email.",
    documents: "The terms you accepted",
  },
};

export const NOTICE_KINDS = ["confirmed", "shipped", "cancelled", "refunded", "late-refund", "double-refund", "new-order"];

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

export function mailLanguage(env) {
  const locale = typeof env.ARKE_LOCALE === "string" && env.ARKE_LOCALE ? env.ARKE_LOCALE : "tr-TR";
  return { locale, lang: locale.toLowerCase().startsWith("tr") ? "tr" : "en" };
}

function moneyIn(locale, currency) {
  try {
    const format = new Intl.NumberFormat(locale, { style: "currency", currency });
    return (minor) => format.format(minor / 100);
  } catch {
    return (minor) => `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

function addressLines(address) {
  const a = address ?? {};
  return [a.line1, a.line2, [a.postcode, a.city].filter(Boolean).join(" "), a.region, a.country].filter(Boolean);
}

function block(rows) {
  return rows.map((r) => `<p style="margin:0 0 12px">${r}</p>`).join("");
}

export function renderNotice({ kind, recipient, order, lines, links, shopName, env }) {
  const { locale, lang } = mailLanguage(env);
  const w = WORDS[lang];
  const money = moneyIn(locale, order.currency);
  const words = w[kind];
  const subject = words.subject(order.id, money(order.total_minor));
  const forShop = recipient === "business";
  const lineText = lines.map((l) => `${l.qty} × ${l.name}${l.variant_label ? ` (${l.variant_label})` : ""}: ${money(l.line_minor)}`);
  const totals = [
    `${w.subtotal}: ${money(order.subtotal_minor)}`,
    ...(order.delivery_minor ? [`${w.delivery}: ${money(order.delivery_minor)}`] : []),
    `${w.total}: ${money(order.total_minor)}`,
  ];
  const showLines = kind === "confirmed" || kind === "new-order" || kind === "shipped";
  const address = showLines ? addressLines(order.address) : [];
  const buyer = forShop ? [order.name, order.email, order.phone].filter(Boolean) : [];
  const note = forShop && order.note ? order.note : "";
  const invoice = forShop && order.invoice?.company ? [order.invoice.company, order.invoice.taxOffice, order.invoice.taxNumber].filter(Boolean) : [];
  const link = forShop ? links.admin && { href: links.admin, label: w.admin } : links.order && { href: links.order, label: w.view };
  const track = kind === "shipped" && links.tracking ? { href: links.tracking, label: w.track } : null;
  const sign = shopName || "";
  const documents = kind === "confirmed" && !forShop ? (links.documents ?? []) : [];

  const textParts = [
    forShop ? "" : w.hello(order.name),
    words.lead,
    `${w.order} #${order.id}`,
    ...(showLines ? [lineText.join("\n"), totals.join("\n")] : [`${w.total}: ${money(order.total_minor)}`]),
    ...(buyer.length ? [`${w.buyer}:\n${buyer.join("\n")}`] : []),
    ...(address.length ? [`${w.address}:\n${address.join("\n")}`] : []),
    ...(invoice.length ? [`${w.invoice}:\n${invoice.join("\n")}`] : []),
    ...(note ? [`${w.note}: ${note}`] : []),
    ...(track ? [`${track.label}: ${track.href}`] : []),
    ...(link ? [`${link.label}: ${link.href}`] : []),
    ...(documents.length ? [[`${w.documents}:`, ...documents.map((d) => `${d.label}: ${d.href}`)].join("\n")] : []),
    forShop ? "" : w.reply,
    sign,
  ].filter(Boolean);

  const anchor = (l) => `<a href="${escape(l.href)}" style="color:#1a56db">${escape(l.label)}</a>`;
  const html = [
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${escape(subject)}</title></head>`,
    '<body style="margin:0;padding:24px;background:#ffffff;color:#111111;font:16px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif">',
    '<div style="max-width:560px;margin:0 auto">',
    block([...(forShop ? [] : [escape(w.hello(order.name))]), escape(words.lead)]),
    `<p style="margin:0 0 8px;font-weight:600">${escape(w.order)} #${escape(order.id)}</p>`,
    showLines
      ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 12px">${lines
          .map(
            (l) =>
              `<tr><td style="padding:4px 0">${escape(l.qty)} × ${escape(l.name)}${l.variant_label ? ` (${escape(l.variant_label)})` : ""}</td><td style="padding:4px 0;text-align:right;white-space:nowrap">${escape(money(l.line_minor))}</td></tr>`,
          )
          .join("")}</table>${block(totals.map(escape))}`
      : block([escape(`${w.total}: ${money(order.total_minor)}`)]),
    buyer.length ? block([`<strong>${escape(w.buyer)}</strong><br>${buyer.map(escape).join("<br>")}`]) : "",
    address.length ? block([`<strong>${escape(w.address)}</strong><br>${address.map(escape).join("<br>")}`]) : "",
    invoice.length ? block([`<strong>${escape(w.invoice)}</strong><br>${invoice.map(escape).join("<br>")}`]) : "",
    note ? block([`<strong>${escape(w.note)}:</strong> ${escape(note)}`]) : "",
    track ? block([anchor(track)]) : "",
    link ? block([anchor(link)]) : "",
    documents.length ? block([`<strong>${escape(w.documents)}</strong><br>${documents.map(anchor).join("<br>")}`]) : "",
    forShop ? "" : block([escape(w.reply)]),
    sign ? block([escape(sign)]) : "",
    "</div></body></html>",
  ].join("");

  return { subject, text: textParts.join("\n\n"), html };
}
