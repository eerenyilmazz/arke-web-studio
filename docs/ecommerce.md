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
- **Keys** are the client's own (ROADMAP 2.10, `src/lib/client/payment-keys.ts`):
  - In the panel (client → Uygulama → Ödeme) the operator chooses the provider and enters its test keys and its live
    keys, one field at a time. They are stored encrypted with the client's other secrets, outside the client folder,
    never shown again, and out of the agent's reach (the MCP process cannot open the store).
  - The list of providers is `PAYMENT_PROVIDERS`: each entry names the adapter id in `payment-providers.js` and the
    fields its keys need. It is empty until the first real adapter is added; a test keeps the two lists in step. The
    factory's own `test` provider is never listed.
  - At publish time the preview gets `ARKE_PAYMENT_PROVIDER` and the test keys as `PAYMENT_KEYS`; the live site gets
    the same provider and the live keys. Without test keys, the preview keeps the factory's test payment page; without
    live keys, the live site is refused.
  - Changing the provider deletes the saved keys. The payment test approval (below) follows the provider and the test
    keys: changing either means testing again. The live keys cannot be tested without real money, so changing them
    alone keeps the approval.
- **Provider choice** is per client and still open (ROADMAP 2.1): iyzico or PayTR for Türkiye, Stripe for the UK and
  EU, or another. The engine talks to providers through one interface, so each provider is an adapter, not a rewrite.
- **Implementation (`parts/ecommerce/app/payments.js`, `payment-providers.js`, migration `0007_payments.sql`):**
  - The Worker reads `ARKE_PAYMENT_PROVIDER` (the adapter's id) and the secret `PAYMENT_KEYS` (a JSON object with the
    fields the adapter lists in `needs`). Without both, payments are off and the shop takes orders without them.
  - An adapter has `createSession(env, keys, { order, lines, returnUrl, notifyUrl, idempotencyKey })` returning
    `{ sessionId, redirectUrl }`, `verify(env, keys, request, rawBody)` returning `{ eventId, type, sessionId, amount,
    currency }` or null for a bad signature (`type` is `paid`, `failed` or `refunded`), and `refund(env, keys, {
    sessionId, amount, currency, idempotencyKey })` returning `{ refundId }`.
  - `POST /api/orders/<ref>/pay` starts a payment for a pending order. Each attempt is a row with its own
    idempotency key (`<ref>:<attempt>`); an open attempt is reused, so a double click opens one session. A failed
    attempt allows the next one (at most 10). The return path must be on the site.
  - `POST /api/payments/<provider>/webhook` verifies the signature, then checks the event id against
    `payment_events`: an event already handled changes nothing. A paid event must match the attempt's amount and
    currency and the order total. Then: a pending order becomes paid; a cancelled one (the payment came after the 30
    minutes) takes its stock again and becomes paid, or, when the stock is gone, the payment is refunded and the order
    stays cancelled; a second payment for an order already paid is refunded. A refunded event follows a refund made in
    the provider's dashboard. Each outcome is recorded with the event.
  - `POST /api/admin/orders/<id>/refund` refunds the whole payment through the provider with the key
    `<ref>:refund:<attempt>` and moves the order to refunded. Stock does not come back on its own: the business adds
    returned items in the catalogue. Partial refunds come later.
  - The test provider (`test`) works only with `ARKE_PAYMENT_TEST=on`, which the deploy sets on a shop's preview and
    never on the live site. Without a `webhookSecret` in `PAYMENT_KEYS` (the preview), it sends the buyer to its own
    test payment page (`/api/payments/test/checkout/<session>`, `noindex`), where a person confirms or declines the
    payment; the answer goes through the same path as a webhook. With a `webhookSecret` (the factory's tests), it
    redirects straight back and accepts events signed with HMAC-SHA256 of the body (`X-Arke-Test-Signature`).
  - Each attempt records the adapter's mode (`test` or `live`, migration `0011_payment_mode.sql`). An adapter
    reports it with `mode(keys)`; one without it counts as live.
  - The order page (`rules/parts.md`, "Order result") shows paid only from the server's status.
  - Payment event records are deleted with the orders' retention period.
- **Trying a shop before publishing:** the panel's preview runs the shop's own Worker on the operator's computer
  (`wrangler dev`, a local test database and the factory's test payment page), so products can be added in its admin
  screen and orders placed without Cloudflare. Its data is thrown away with the preview folder.
- **Before going live** a test-mode payment is made and a person approves it (ROADMAP 2.9):
  - The operator publishes the preview, places an order there like a buyer and pays it in test mode. The preview's
    database is the preview's own, so test orders never reach the live shop's sales or stock.
  - In the panel (Yayın → Ödeme testi) the factory reads the latest paid order on the preview since its last publish
    (`wrangler d1 execute`, read only) and checks it: the provider confirmed it, it was paid in test mode, the order
    is paid, the amount matches, the accepted terms were stored (Türkiye, the UK and Ireland). Emails and a refund
    are shown but not required, since the email service may not be connected yet.
  - The operator approves with the panel's code. The approval keeps the order, the provider and a fingerprint of the
    payment setup (the provider and a hash of `PAYMENT_KEYS`, never the keys). It is lost when the site, its build,
    the provider or the keys change. It is given only in the panel, never from the terminal or by the agent.
  - A shop cannot go live without it, without a chosen provider and its live keys, or with a test made with another
    provider (the factory's test page included).

## Pricing and stock

- **Delivery charge and region (`parts/ecommerce/app/shop-settings.js`, migration `0012_shop_settings.sql`):** the
  client chooses free delivery, a fixed charge, or a fixed charge that is free from an order amount, and whether the
  shop delivers abroad (`config.shop`: `shippingFee`, `freeShippingOver`, `shipTo`, `corporateInvoice`). The deploy
  sends them in `ARKE_SELLER`; the shop owner can change the charges and the company-invoice option in the admin
  screen (`shop_settings`), and those win. The server adds the charge to the basket and the order, refuses checkout
  while it is not set, refuses other countries for a domestic shop, and refuses an order whose charge changed since
  the buyer saw it. The site shows the settings through `data-arke-shop-fact` (`rules/parts.md`, "Shop facts").
  Company invoice details (name, tax office, tax number) are optional at checkout when the shop asks for them; they
  are stored with the order, shown to the business and erased with the buyer's data.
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
- **Implementation (`parts/ecommerce/app/orders.js`, `order-flow.js`, migration `0006_orders.sql`):**
  - `POST /api/checkout` takes the basket and the buyer's name, email, phone, delivery address and note. It refuses
    (409, with the checked basket) unless every line is `ok`, so the visitor always confirms a changed price or
    quantity first. It then takes the stock with a guarded decrement per line (never below zero; a line that runs out
    at the same moment gives back what was taken) and writes the order, its lines (name, option, SKU, unit price,
    quantity, held quantity) and its first event in one batch. Honeypot field, 10 checkouts per visitor per hour.
  - Statuses: `pending` (the "received" order, waiting for payment, stock held for 30 minutes), `paid`, `shipped`,
    `delivered`, `cancelled`, `refunded`. Allowed moves: pending to paid or cancelled; paid to shipped or refunded;
    shipped to delivered or refunded; delivered to refunded. Each move is one batch guarded by the current status, so
    two moves at once cannot both happen; cancelling a pending order puts its held stock back in the same batch.
  - Sources: `checkout`, `admin`, `expiry` and `provider`. The admin screen may only cancel a pending order, mark a
    paid one shipped and a shipped one delivered. Paid and refunded come only from the payment part (2.6).
  - An unpaid order is cancelled when its 30 minutes end: on the next basket check, checkout, order view or admin list,
    and on the daily cron (each part may give `core.js` a `cron` hook). A payment that arrives after that is the
    payment part's case (refund or re-take the stock), never a silent `paid`.
  - `GET /api/orders/<ref>` shows an order by its random 24-character reference: number, status, lines and totals, no
    personal data. The admin screen lists orders by status, shows the buyer, address, lines and history, and moves them.
  - Personal data: orders are found by email, name or phone; erasing one blanks the buyer's details and keeps the
    amounts for the accounts; orders older than the market's retention period are deleted (a pending one never).
  - Stock in the admin screen is what is left to sell: held items are already taken out of it.
- The order result page shows success only for a paid order; a failed payment offers a safe retry on the same order.
- Notifications (ROADMAP 2.7): a confirmation email to the buyer, a notification to the business, and a dispatch email
  with the tracking link when the business adds one.
  - **Implementation (`parts/ecommerce/app/order-notices.js`, `order-mail.js`, `mail-providers.js`, migrations
    `0008_order_tracking.sql` and `0009_order_notices.sql`):**
    - The email service is chosen per client, like the payment provider. The Worker reads `ARKE_MAIL_PROVIDER` (the
      adapter's id) and the secret `MAIL_KEYS`, a JSON object with `from` (`"Shop name <orders@shop.example>"`), the
      optional `notify` (the business's address for new orders) and `replyTo`, and the fields the adapter lists in
      `needs`. Without them, no email is sent and orders work as before.
    - An adapter has `send(env, keys, { from, to, replyTo, subject, text, html, idempotencyKey })` returning
      `{ messageId }`. Only the test adapter (`test`, with `ARKE_MAIL_TEST=on`) exists yet.
    - Emails follow the order history (`order_events`), so no part has to remember to send one: paid → confirmation
      to the buyer and a new order note to the business; shipped → dispatch email with the tracking link; cancelled by
      the business → cancellation; refunded, a late payment refunded, a second payment refunded → refund email. An
      unpaid order that times out sends nothing.
    - Each email has one key (`<order>:<kind>:<recipient>`), stored once in `order_notices` and passed to the service
      as the idempotency key, so a repeated provider message never sends a second email.
    - Sending runs after each change (`settle` in `core.js`), when the admin screen opens an order, and in the daily
      job. A failed send is tried again later (2 minutes, then 15, 60, 360) and given up after 5 tries; an email older
      than 48 hours is not sent any more. The admin screen lists each order's emails and their state.
    - Emails are written in the site's language and the market's money format; what the buyer typed is escaped.
      They are built from the order when sent, so `order_notices` holds no personal data; an erased buyer gets no
      email. Records are deleted with the orders' retention period.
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
- **Implementation (`parts/ecommerce/app/legal.js`, `legal-texts.js`, migration `0010_order_documents.sql`):**
  - The deploy sends the seller's facts to the Worker as `ARKE_SELLER` (`src/lib/client/seller.ts`): business and
    company name, company and VAT numbers, address, email, phone, country, and the shop terms in `config.shop`
    (`returnDays` at least 14, `returnAddress`, `returnShipping` seller or buyer, `returnCarrier`, `deliveryDays`
    at most 30).
  - Markets: Türkiye (Ön Bilgilendirme Formu and Mesafeli Satış Sözleşmesi, accepted at checkout and filled with the
    order; a Cayma Hakkı ve İade page), the UK and Ireland (terms of sale accepted at checkout; a cancellation or
    withdrawal and returns page with the model form), the US (a returns and refunds page). Germany, the Netherlands
    and the rest have no texts yet, and their checkout is refused.
  - While a fact the market needs is missing, the texts are not shown and checkout is refused. The panel and
    `get_client_status` → `sale` list what is missing, and the business's own duties (ETBİS, İYS, e-Arşiv; VAT,
    the ICO fee; sales tax).
  - Each version of the texts has an id (`<market>-<revision>-<hash of the facts>`). Checkout needs the current id
    in `accept`; an old id is refused with 409, so the buyer reads the changed text again.
  - The accepted texts, filled with the buyer and the order, are stored with the order and shown at
    `/api/orders/<ref>/documents/<id>` (no scripts, `noindex`). The confirmation email and the admin screen link to
    them. They are deleted when the buyer's data is erased, and with the order after the retention period.
  - Rules for the agent: `rules/parts.md` ("Legal texts").
- Business duties the site cannot fulfil (ETBİS, İYS, invoicing, VAT registration) are shown to the operator as a
  checklist, not claimed on the site.
