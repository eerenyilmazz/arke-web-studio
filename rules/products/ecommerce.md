# E-commerce sites: the pages and what each one holds

The kind-specific part of an e-commerce site (a shop that sells products online, paid with the client's own payment
account). Everything shared by every kind stays where it is: the brand and the plan (`rules/custom/brand.md`,
`rules/custom/plan.md`), how pages are written and checked (`rules/custom/build.md`), the ready-made parts and their
markup (`rules/parts.md`), market, privacy and local search rules (`rules/markets.md`, `rules/privacy.md`,
`rules/local-seo.md`). Read this file before writing or changing pages of an e-commerce site.

The factory's parts do the selling: the catalogue, the basket, checkout and the order result are tested code you place
and design, never code you write. Use only the parts `rules/parts.md` describes; a part that is not there yet is not
on the site, and you say so in the summary instead of building a stand-in.

## Pages

Home, about and contact as listed in `config.pages`; the shop pages (shop, delivery and returns, basket, checkout,
order) are always there on an e-commerce site. At these paths inside `site/`:

```
index.html                 home
shop/index.html            all products (the catalogue part), with categories
about/index.html           about
contact/index.html         contact
delivery/index.html        delivery and returns
basket/index.html          the basket (the basket part); sepet/ on Turkish-only sites
checkout/index.html        checkout (the checkout part); odeme/ on Turkish-only sites
order/index.html           the order result (the order part); siparis/ on Turkish-only sites
404.html                   always
legal pages                per market, below
<locale>/…                 the same pages for each extra locale, written by the translation job only
```

Every page has its designed page hero (`rules/custom/brand.md`, "Signature design" 6), except the basket, checkout and
order pages: those keep the header and footer and go straight to the task. The header carries the shop link and the
basket link with its count; there is no other primary action on an e-commerce site.

## What each page holds

- **Home:** the signature hero (`rules/custom/brand.md`) that says what the shop sells, for whom and from where; then a
  small selection from the catalogue (the catalogue part with `data-limit`), what makes the products different (only
  facts the client gave: where they are made, by whom, from what), delivery and returns in one line, and the way to the
  shop. `Store` or a more specific type in the JSON-LD (`rules/local-seo.md`).
- **Shop:** the catalogue part with its category filter. You design the product card and the grid; the part fills in
  name, price, image and category. An empty state in the page language for an empty catalogue or category.
- **Product page:** when the catalogue part has a product page, design it as the shop's best page: large photos the
  client gave, name, price, the variants and stock the part shows, one "Add to basket" button, and right beside it
  delivery time, delivery cost and returns in short. The description is the client's own text, never invented.
- **Basket:** the basket part. Lines with photo, name, variant, quantity and line price; the total with delivery shown
  as a separate line; one button to checkout; a way back to the shop. The part recalculates prices and stock on the
  server, so never show a price that the page computed itself.
- **Checkout:** the checkout part. One column, as few fields as the order needs, the total and what it includes visible
  until the end, the links to the legal pages next to the button, and the button wording the market requires (below).
  No account, no newsletter box, no upsell on this page.
- **Order result:** the order part. Clear success or failure in the first line, the order number, what happens next
  (an email, delivery time), and the contact details. A failure says the card was not charged when the part says so,
  and offers to try again.
- **About:** the business's own story and facts the client gave; no invented history, awards or numbers.
- **Contact:** as on a showcase site (`rules/products/showcase.md`, "Contact"), with the enquiry form part when the
  client wants questions by form.
- **Delivery and returns:** where they deliver, how long it takes, what it costs (and from what order value it is
  free, when the client gave one), how to return an item, within how many days, and who pays for the return. Only the
  client's own terms; missing terms are questions for the operator, never filled in.
- **404:** in the site's design, with a way back to the shop.

## Design rules for selling

- **Prices** in the market's format (`rules/markets.md`), including VAT for consumers, and the same price everywhere
  the product appears. A crossed-out "was" price only when the client gave the earlier price and the dates; never an
  invented discount.
- **Product photos** are the client's own, the same aspect ratio across the grid, with alt text that says what is in
  the photo (product, colour, angle). Without photos, the grid uses a designed placeholder in the brand's language and
  the summary says photos are missing; never stock photos of other products.
- **Stock and variants** come from the part. "Out of stock" items stay visible with the state shown; never a fake
  "only 2 left", countdown, "12 people are looking" or any other pressure the shop cannot prove.
- **Reviews and ratings** only from what the client gave, with the source; no stars without real reviews.
- **The buying path** stays calm and fast: no animation on the basket, checkout or order pages beyond the part's own
  state changes, no layout shift when the basket count changes, and every control at least 44px and reachable by
  keyboard with a visible focus ring.
- **The signature motion** lives on the home page and the product page's first view; the brand is felt in type,
  colour and photography on every other page, not in motion.

## Legal pages per market

An online shop sells at a distance, so every market asks for more than a showcase site. Write each page plainly from
the config facts and the client's own terms, list every missing fact as a question for the operator, and tell the
operator in the summary that the client should have them checked. The ready texts for these pages come with the
factory's legal-pages part (ROADMAP 2.8); until then, write only what the facts support.

- **Türkiye:** an **Ön Bilgilendirme Formu** and a **Mesafeli Satış Sözleşmesi** linked next to the checkout button;
  the **cayma hakkı** (right of withdrawal) and its exceptions on the delivery and returns page; the seller's full
  identity (trade name, address, phone, email, MERSİS or tax number) in the footer; the **KVKK Aydınlatma Metni**
  (`rules/privacy.md`). Registering with ETBİS is the business's own duty: mention it to the operator, do not claim it
  on the site unless the client says it is done.
- **United Kingdom:** the trader's identity and address, the total price with VAT and delivery before the order is
  placed, the 14-day cancellation right with how to cancel, the returns policy, and the privacy notice. The checkout
  button says that the order means paying ("Place order and pay").
- **Ireland and the EU:** as in the UK, with the 14-day right of withdrawal and the model withdrawal form on the
  delivery and returns page.
- **Germany:** as in the EU, plus the Impressum, and the checkout button worded as an order with an obligation to pay
  ("zahlungspflichtig bestellen", or "Buy now" in English).
- **United States:** a returns and refunds policy, the privacy notice, and taxes and delivery shown before payment.

## Standard words

The same words for the same things, in addition to `rules/markets.md` ("Standard words"). UK English says "basket",
US English says "cart"; never mix them on one site.

| Thing | Turkish | English (UK) | English (US) |
|---|---|---|---|
| Shop | Mağaza | Shop | Shop |
| Add to basket | Sepete ekle | Add to basket | Add to cart |
| Basket | Sepet | Basket | Cart |
| Checkout | Ödeme | Checkout | Checkout |
| Order button | Siparişi onayla ve öde | Place order and pay | Place order |
| Out of stock | Tükendi | Out of stock | Out of stock |
| Delivery | Teslimat | Delivery | Shipping |
| Delivery and returns | Teslimat ve iade | Delivery and returns | Shipping and returns |
| Order received | Siparişiniz alındı | Thank you, your order is placed | Thank you for your order |
| Payment failed | Ödeme alınamadı | Payment did not go through | Payment didn't go through |
