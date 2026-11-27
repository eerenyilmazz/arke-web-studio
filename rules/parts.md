# Ready-made parts (app sites: e-commerce, booking, restaurant)

App sites run the factory's tested code. You design and place the parts; you never write their code.

## What you must not do

- Never write or edit anything under `app/`, `js/arke-parts.js`, `js/arke-basket.js`, or a page at `admin/`, `api/` or `media/`. The factory installs and replaces these files. The Worker answers `/admin`, `/api/*` and `/media/*` before any page.
- Never invent catalogue entries as page text. Products, services and menu items live in the client's admin screen; the page shows whatever is there.
- No payment, basket or booking code of your own. The basket is a factory part (below); payment and booking arrive as factory parts in later versions.

## Catalogue (products, services, menu)

Load the script once per page that uses a part: `<script src="/js/arke-parts.js" defer></script>`.

```html
<section data-arke-catalog data-category="tatlilar" data-limit="6">
  <div class="filters">
    <button type="button" data-arke-filter="">Tümü</button>
    <button type="button" data-arke-filter="tatlilar">Tatlılar</button>
  </div>
  <template data-arke-item data-list-class="menu-grid">
    <article class="menu-card">
      <img data-field="image" alt="">
      <h3 data-field="name"></h3>
      <p data-field="description"></p>
      <span data-field="price"></span>  <span data-field="duration"></span>  <small data-field="category"></small>
    </article>
  </template>
  <p data-arke-empty hidden>Menü yakında burada.</p>
</section>
```

- You design the `<template>` freely. Fields: `name`, `description`, `price` (formatted for the page language), `image`, `category`, `duration` (services, in minutes). An empty field hides itself; an item without an image drops its `<img>`.
- `availability` shows only when an item is sold out; write the sold-out words in the page language inside it (`<span data-field="availability">Tükendi</span>`), otherwise the part writes "Tükendi" or "Sold out". Each item's root gets `data-available="true"` or `"false"`, so a sold-out card can be styled with `[data-available="false"]`. Never write stock numbers or "only a few left" on the page: stock lives in the admin screen.
- The rendered items go into one wrapper `<div>` after the template. `data-list-class` sets that wrapper's class, so it is your grid.
- `data-category` (a category slug), `data-limit` and the filter buttons are optional. Filter buttons get `aria-pressed`; style `[aria-pressed="true"]`.
- Always write the empty state (`data-arke-empty`) in the page language. It also shows when the catalogue cannot load.
- Style the loading moment with CSS, e.g. a min-height on the wrapper. No skeleton scripts.

## Contact and enquiry forms (inbox)

```html
<form data-arke-inquiry data-sent="Teşekkürler, size döneceğiz." data-error="Gönderilemedi, lütfen arayın.">
  <label>Adınız <input name="name" required maxlength="120" autocomplete="name"></label>
  <label>Telefon veya e-posta <input name="contact" required maxlength="160"></label>
  <label>Konu <input name="subject" maxlength="160"></label>
  <label>Mesajınız <textarea name="message" maxlength="4000"></textarea></label>
  <button type="submit">Gönder</button>
  <p data-arke-status role="status"></p>
</form>
```

- Use only these field names: `name`, `contact`, `subject` (optional), `message`. Write `data-sent` and `data-error` in the page language.
- Do not add an `action` attribute: the script sends the form.
- The form gets `data-state="sent"` or `data-state="error"`; style those states.
- Keep the phone, e-mail and WhatsApp buttons next to the form.
- New messages appear in the client's admin screen, and in the notification address if the operator set one.

## Shop parts (e-commerce)

The product page part is added here, with its markup, when the factory builds it. Until a part is listed here it does not exist: do not build it, and name what is missing in the
summary. How the pages around them look and what they hold is in `rules/products/ecommerce.md`.

### Basket

Every page of a shop loads both scripts: `<script src="/js/arke-parts.js" defer></script>` and
`<script src="/js/arke-basket.js" defer></script>`. The basket lives in the visitor's browser (no account, no cookie);
the server prices it and checks stock at every step, so the page never shows its own prices or totals.

In a catalogue card, add an option list and an add button:

```html
<template data-arke-item>
  <article class="product-card">
    <h3 data-field="name"></h3>  <span data-field="price"></span>
    <label>Beden <select data-field="variants"></select></label>
    <span data-field="availability">Tükendi</span>
    <button type="button" data-arke-add>Sepete ekle</button>
  </article>
</template>
```

- `variants` lists the item's options (size, colour) with sold-out ones disabled, picks the first one in stock, and
  updates the card's `price` when another is chosen. An item without options drops the `<select>` and its `<label>`.
- `data-arke-add` is disabled for a sold-out item; after a successful add it gets `data-state="added"` for a moment.
- Anywhere in the header: `<span data-arke-basket-count hidden></span>` shows the number of items and hides itself at 0.
- One `<p data-arke-basket-status></p>` per page shows "added", "sold out" and similar messages; style it as a quiet
  notice. Without it the messages are read out to screen readers only.

The basket page (`basket/index.html`):

```html
<section data-arke-basket>
  <template data-arke-line data-list-class="basket-lines">
    <article class="basket-line">
      <img data-field="image" alt="">
      <span data-field="name"></span> <span data-field="variant"></span> <span data-field="price"></span>
      <button type="button" data-arke-step="-1" aria-label="Bir azalt">−</button>
      <input data-field="qty" type="number" aria-label="Adet">
      <button type="button" data-arke-step="1" aria-label="Bir artır">+</button>
      <span data-field="total"></span>
      <p data-field="notice"></p>
      <button type="button" data-arke-remove>Kaldır</button>
    </article>
  </template>
  <p data-arke-empty hidden>Sepetiniz boş.</p>
  <p data-arke-error hidden>Sepet şu an yüklenemedi. Lütfen sayfayı yenileyin.</p>
  <div data-arke-summary hidden>
    <span data-field="count"></span> ürün · Ara toplam <span data-field="subtotal"></span>
    · Kargo <span data-field="delivery"></span> · Toplam <span data-field="total"></span>
    <p data-arke-shop-fact="shipping"></p>
    <a href="/checkout/" data-arke-checkout>Ödemeye geç</a>
  </div>
</section>
```

- Fields: `image`, `name`, `variant`, `price` (one item), `qty` (an `<input>` or plain text), `total` (the line),
  `notice`; in the summary `count`, `subtotal`, `delivery` (the charge, or "Ücretsiz" / "Free") and `total`.
- Each line's root gets `data-status`: `ok`, `price-changed`, `reduced` (fewer in stock than asked), `sold-out` or
  `unavailable`. Lines that are not `ok` show their `notice`; style `[data-status="sold-out"]` and
  `[data-status="unavailable"]` as set aside, since they are not ordered.
- The notices come in Turkish or English from the page's `lang`. For another language, write them on the
  `data-arke-basket` element: `data-msg-price-changed` (`{old}` and `{now}` are the prices), `data-msg-reduced`
  (`{n}` is the quantity left), `data-msg-sold-out`, `data-msg-unavailable`, `data-msg-error`; on an add button
  `data-msg-added`, `data-msg-sold-out`, `data-msg-unavailable`, `data-msg-reduced`, `data-msg-error`, `data-msg-full`.
- `data-arke-checkout` gets `aria-disabled="true"` while nothing in the basket can be ordered; style that state.
- Write the empty and error states in the page language. Use "basket" in UK English and "cart" in US English.

### Checkout

The checkout page (`checkout/index.html`) shows the basket again (the `data-arke-basket` markup above, usually with
plain-text quantities) and this form below it:

```html
<form data-arke-checkout-form data-arke-next="/order/">
  <label>Ad soyad <input name="name" autocomplete="name" required maxlength="120"></label>
  <label>E-posta <input name="email" type="email" autocomplete="email" required maxlength="160"></label>
  <label>Telefon <input name="phone" type="tel" autocomplete="tel" required maxlength="30"></label>
  <label>Adres <input name="line1" autocomplete="address-line1" required maxlength="200"></label>
  <label>Adres (devam) <input name="line2" autocomplete="address-line2" maxlength="200"></label>
  <label>İlçe <input name="region" autocomplete="address-level2" maxlength="80"></label>
  <label>İl <input name="city" autocomplete="address-level1" required maxlength="80"></label>
  <label>Posta kodu <input name="postcode" autocomplete="postal-code" maxlength="20"></label>
  <label>Sipariş notu <textarea name="note" maxlength="1000"></textarea></label>
  <fieldset data-arke-invoice hidden>
    <legend>Şirket adına fatura (isteğe bağlı)</legend>
    <label>Şirket unvanı <input name="invoiceCompany" maxlength="160"></label>
    <label>Vergi dairesi <input name="invoiceTaxOffice" maxlength="80"></label>
    <label>Vergi numarası <input name="invoiceTaxNumber" maxlength="20"></label>
  </fieldset>
  <input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" class="visually-hidden">
  <label class="accept"><input type="checkbox" name="accept" data-arke-legal-accept>
    <a href="/cayma-ve-iade/" data-arke-legal-link="on-bilgilendirme">Ön Bilgilendirme Formu</a>'nu ve
    <a href="/cayma-ve-iade/" data-arke-legal-link="mesafeli-satis">Mesafeli Satış Sözleşmesi</a>'ni okudum, onaylıyorum.</label>
  <p data-arke-form-status role="status"></p>
  <button type="submit">Siparişi onayla ve öde</button>
</form>
<dialog data-arke-legal-view aria-label="Satış koşulları">
  <div data-arke-legal-body></div>
  <button type="button" data-arke-legal-close>Kapat</button>
</dialog>
```

- Only these field names are sent: `name`, `email`, `phone`, `line1`, `line2`, `city`, `region`, `postcode`,
  `country` (two letters; without it, the shop's own country), `note`, and the company invoice fields
  `invoiceCompany`, `invoiceTaxOffice`, `invoiceTaxNumber`. Label them in the market's order and words (UK: address
  line 1 and 2, town or city, county, postcode; company name and VAT number for the invoice). Ask for nothing else.
- Always include the `data-arke-invoice` fieldset, hidden. The part shows it only when the shop asks for company
  invoices, and keeps it out of the order otherwise.
- A shop that delivers only within its country refuses other countries at checkout. Offer a country field only when
  it delivers abroad (`data-arke-shop-fact="ship-to"` below).
- `website` is the trap for bots: keep it, hidden off screen, never `display:none`.
- On submit the server checks the basket again. If anything changed, nothing is ordered, the status line says so and
  the basket above shows its notices. Otherwise the order is created, the items are held for the visitor for 30
  minutes, the basket is emptied and the visitor goes to `data-arke-next` with `?order=…` added.
- The terms the buyer accepts ("Legal texts" below) sit right above the button. The box is never pre-ticked.
- The form disables its button and gets `aria-busy="true"` while sending; style that state.
- Status texts come in Turkish or English; for another language, set `data-msg-changed`, `data-msg-invalid`,
  `data-msg-empty`, `data-msg-busy`, `data-msg-order-error` and `data-msg-created` (`{n}` is the order number) on
  the form.
- After the order is created the visitor goes straight to the payment provider's own page, and comes back to
  `data-arke-next` (the order page below). While no provider is connected they go to the order page directly. An
  order that is not paid within the 30 minutes cancels itself and its items go back on sale.

### Shop facts

Delivery charges, the free-delivery threshold, where the shop delivers and the delivery and return periods are the
shop's own settings: the client gives them in the form, and the shop owner can change the charges later in their
admin screen. **Never write these amounts or periods into a page.** Place an element and the part fills it:

```html
<p data-arke-shop-line hidden><span data-arke-shop-fact="shipping"></span></p>
<p data-arke-shop-line hidden>En geç <span data-arke-shop-fact="delivery-days"></span> içinde kargoda</p>
<p data-arke-shop-line hidden><span data-arke-shop-fact="return-days"></span> içinde iade</p>
<p data-arke-shop-fact="ship-to" hidden></p>
```

- `shipping` gives "Kargo ücretsiz", "Kargo 79 ₺" or "Kargo 79 ₺; 1.000 ₺ ve üzeri siparişlerde ücretsiz" (in
  English from an English page). `delivery-days` and `return-days` give "5 gün" / "5 days". `ship-to` says whether
  the shop delivers abroad.
- Put `shipping` near the add-to-basket button on product pages, in the basket summary and on the delivery and
  returns page; the home page may show it in one short line.
- Any words around a fact go inside a `data-arke-shop-line` wrapper with that one fact, written `hidden`. The part
  shows the wrapper once the fact is filled, and keeps it hidden while the fact is not set or cannot be loaded, so a
  half sentence ("En geç içinde kargoda") never shows. Never put two facts in one wrapper. An element gets
  `data-state="ready"`, `"empty"` or `"error"`. For another language set `data-msg-shipping-free`, `data-msg-shipping-fee` (`{fee}`),
  `data-msg-shipping-over` (`{fee}`, `{over}`), `data-msg-days` (`{n}`), `data-msg-ship-domestic` and
  `data-msg-ship-abroad` on the element.
- While the delivery charge is not set, `get_client_status` → `sale.missing` lists it and the shop cannot take
  orders. Ask the operator; never assume free delivery.

### Legal texts

The factory writes the legal texts of an online shop (`docs/ecommerce.md`, "Legal"). You never write them, never
copy them into a page, and never change their wording. You place them and style them.

- `GET /api/legal` (or `get_client_status` → `sale`) says which texts the market has. Today: Türkiye
  (`on-bilgilendirme`, `mesafeli-satis`, `cayma-iade`), the United Kingdom and Ireland (`terms`, `returns`), the
  United States (`returns`). Germany and other markets have none yet: say so to the operator; the shop cannot take
  orders there yet.
- **Accepting at checkout:** for Türkiye, the UK and Ireland, put the checkbox and the links in the checkout form as
  above, with the texts' own names (UK and Ireland: "I have read and accept the terms of sale", linking
  `data-arke-legal-link="terms"`). A link opens the text, filled with the basket and the details typed so far, in the
  `data-arke-legal-view` dialog; without JavaScript it goes to its `href`, so point the `href` at the returns page.
  The US has nothing to accept: leave the box out.
- **The returns page** (`cayma-ve-iade/` in Turkish, `returns/` in English) holds only the factory text in your
  layout. Link it from the footer next to the privacy notice, and from the checkout:

```html
<main data-arke-legal="cayma-iade">
  <p>Cayma hakkı ve iade koşulları yükleniyor…</p>
</main>
```

- Use the id of the market (`cayma-iade` or `returns`). The part fills the element and sets `data-state="ready"`,
  or `data-state="error"`. Style `.arke-legal` (`h1`, `h2`, `p`, `ul`) with the site's text styles.
- Status texts for another language: `data-msg-accept`, `data-msg-terms-changed` and `data-msg-terms-error` on the
  form.
- Missing facts (`sale.missing`): the texts are not shown and orders are refused until the operator gives them. Ask
  for them in your summary, and give the operator the business's own duties (`sale.duties`) as a list.

### Order result

The order page (`order/index.html`) reads the order from its address (`?order=…`) and shows one state at a time:

```html
<section data-arke-order>
  <div data-arke-order-state="pending" hidden>
    <p>Ödemeniz bekleniyor. Ödeme sayfasını kapattıysanız buradan devam edebilirsiniz.</p>
    <button type="button" data-arke-pay>Ödemeyi tamamla</button>
  </div>
  <div data-arke-order-state="paid" hidden>
    <h1>Siparişiniz alındı</h1>
    <p>Sipariş no <span data-field="number"></span> · Toplam <span data-field="total"></span></p>
  </div>
  <div data-arke-order-state="cancelled" hidden><p>Ödeme süresi dolduğu için sipariş iptal edildi; kartınızdan ücret alınmadı.</p></div>
  <div data-arke-order-state="refunded" hidden><p>Bu siparişin ödemesi iade edildi.</p></div>
  <div data-arke-order-state="missing" hidden><p>Sipariş bulunamadı.</p></div>
  <div data-arke-order-state="error" hidden><p>Sipariş şu an yüklenemedi. Lütfen sayfayı yenileyin.</p></div>
  <template data-arke-order-line data-list-class="order-lines">
    <div class="order-line"><span data-field="name"></span> <span data-field="variant"></span> × <span data-field="qty"></span> <span data-field="total"></span></div>
  </template>
</section>
```

- States: `pending`, `paid` (also shipped and delivered), `cancelled`, `refunded`, `missing`, `error`. Write each
  one in the page language. `paid` is shown only once the provider has confirmed the payment, never on the way back
  from the provider's page alone: until then the page shows `pending` and checks again for a minute.
- `data-arke-pay` starts the payment again for the same order without a second charge. Do not add another button.
- Fields: `number`, `total`, `subtotal`, `delivery`; in the optional line template `name`, `variant`, `qty`, `price`, `total`.
- The section gets `data-state` (the state shown) and `data-status` (the order's status) for styling. For another
  language, set `data-msg-pay-error` on it.

## The admin screen

The client manages the catalogue, messages and (in a shop) orders at `/admin`, with a password the operator sets in the panel. Do not link to it from the public pages. Do not mention it in page text.
