# E-commerce: architecture and business rules

What the factory's e-commerce engine must do, for the people (and development agents) who build Plan 2
(`ROADMAP.md`). The site agent never reads this file: it designs pages from `rules/products/ecommerce.md` and places
parts from `rules/parts.md`. Every rule here is an acceptance criterion for the part that implements it.

## Layers and who owns them

| Layer | What | Owner |
| --- | --- | --- |
| Pages and design | HTML, CSS, responsive layout, copy, the product card and page templates, page-level SEO | The site agent (`rules/products/ecommerce.md`) |
| Factory parts | Catalogue, product page, basket, checkout, order result: markup contracts and their scripts | The factory (`parts/shared/`, `parts/ecommerce/`, `rules/parts.md`) |
| Commerce engine | Products, stock, pricing, orders, payments, in the client's Worker with D1 and R2 | The factory (`parts/*/app/`, `parts/*/migrations/`) |
| External services | Payment provider, delivery, email, tax and invoicing | The client's own accounts; the factory connects them |

The agent may design and place everything in the first layer and nothing below it. Selling logic is never generated
per site: every client runs the same tested engine.

## Payments

- **Card data never reaches our code.** The checkout uses the provider's hosted page or embedded form; the Worker
  never receives, logs or stores card numbers. PCI DSS stays with the provider (the lightest self-assessment level).
- **3D Secure** is handled by the provider's flow; the engine follows the provider's result, never skips it.
- **An order is paid only on a verified provider message:** the callback or webhook signature is checked with the
  client's secret, and the amount, currency and order reference must match the order. A browser redirect alone never
  marks an order paid.
- **Idempotency:** every provider event is recorded by its id; a repeated or late event changes nothing. Creating a
  payment session uses an idempotency key per order, so a double click or a retry never charges twice.
- **Refunds** go through the provider's API from the admin screen and are recorded on the order.
- **Keys** are the client's own (ROADMAP 2.10): stored encrypted by the panel, sent to the Worker as secrets at publish
  time, never visible to the site agent or in the site's files.
- **Provider choice** is open (ROADMAP 2.1): iyzico or PayTR for Türkiye, Stripe for the UK and EU. The engine talks to
  providers through one interface, so a second provider is an adapter, not a rewrite.
- **Before going live** a test-mode payment is made and a person approves it (ROADMAP 2.9).

## Pricing and stock

- **The server is the only source of truth** for price, discount, delivery cost and stock. The page shows what the
  engine returns; the basket and checkout recalculate on the server at every step.
- Prices are stored in minor units with the currency, VAT-inclusive for consumers, rounded once per line.
- Discounts and coupons exist only as engine rules the client sets in the admin screen; a "was" price needs the
  earlier price and its dates.
- Stock is checked when an item is added and again at checkout, and is held for the length of the payment window;
  a failed or abandoned payment releases it.

## Basket

- Guest checkout: no account is needed. The basket lives in the visitor's browser (no cookie, no tracking) and
  survives visits.
- On every load the basket is checked against the engine: a sold-out item or a changed price is shown to the visitor
  with a clear message, never silently changed.
- `POST /api/basket` (`parts/ecommerce/app/basket.js`) takes item, variant, quantity and the price the visitor last
  saw, and returns each line's price, quantity and status (`ok`, `price-changed`, `reduced`, `sold-out`,
  `unavailable`) with the subtotal. One currency per basket; at most 50 lines and 99 of each; rate limited per visitor.
  It never returns stock numbers beyond capping a quantity.

## Orders

- An order is created as pending before the visitor goes to the provider, then moves through: received, paid,
  shipped, delivered, cancelled or refunded (ROADMAP 2.5). Every change is recorded with its time and source.
- The order result page shows success only for a paid order; a failed payment offers a safe retry on the same order.
- Notifications (ROADMAP 2.7): a confirmation email to the buyer, a notification to the business, and a dispatch email
  with the tracking link when the business adds one.
- Order records are kept for the market's period and then deleted (`docs/privacy.md`, `src/lib/client/privacy.ts`).

## Product pages and search

- Each product has a slug made from its name; once published it does not change, and a renamed product keeps its old
  address as a redirect.
- The part writes each product page's title, meta description, canonical link, Open Graph image and `Product` JSON-LD
  (price, currency, availability) from the catalogue, and adds product pages to the sitemap.
- Basket, checkout and order pages are `noindex` and disallowed in `robots.txt`.

## Tax, invoices, delivery

- VAT is included in consumer prices and shown on the order; invoices (e-Arşiv / e-fatura in Türkiye) are issued in
  the business's accounting system. The engine exports orders for it; it does not issue invoices itself.
- Delivery: flat rates per zone and a free-delivery threshold set by the client; carrier integrations are later.

## Legal

- The legal pages come from the legal-pages part (ROADMAP 2.8): templates kept to current law per market, filled with
  the client's facts, reviewed by a lawyer before sale (`ROADMAP.md` 1.4). Nothing legal is generated freely.
- Business duties the site cannot fulfil (ETBİS, İYS, invoicing, VAT registration) are shown to the operator as a
  checklist, not claimed on the site.
