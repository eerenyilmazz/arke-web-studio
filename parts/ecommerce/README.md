# E-commerce parts

Parts only e-commerce sites use, built in Plan 2 (`ROADMAP.md`): cart (2.4), orders (2.5), payments (2.6), order emails (2.7), legal texts (2.8). Layout and
rules: `parts/README.md`. What each part must do (payments, pricing, stock, orders): `docs/ecommerce.md`.

| Part | Files | Published at |
| --- | --- | --- |
| Basket (2.4) | `app/basket.js`, `site/arke-basket.js` | `app/parts/basket.js`, `site/js/arke-basket.js` |
| Payments (2.6) | `app/payments.js`, `app/payment-providers.js`, `migrations/0007_payments.sql`, the pay step and order page in `site/arke-basket.js` | `app/parts/payments.js`, `app/parts/payment-providers.js`, `app/migrations/0007_payments.sql` |
| Orders (2.5) | `app/orders.js`, `app/order-flow.js`, `migrations/0006_orders.sql`, `migrations/0008_order_tracking.sql`, the checkout form in `site/arke-basket.js` | `app/parts/orders.js`, `app/parts/order-flow.js`, `app/migrations/0006_orders.sql`, `app/migrations/0008_order_tracking.sql` |
| Legal texts (2.8) | `app/legal.js`, `app/legal-texts.js`, `migrations/0010_order_documents.sql`, the consent box and returns page in `site/arke-basket.js` | `app/parts/legal.js`, `app/parts/legal-texts.js`, `app/migrations/0010_order_documents.sql` |
| Order emails (2.7) | `app/order-notices.js`, `app/order-mail.js`, `app/mail-providers.js`, `migrations/0009_order_notices.sql` | `app/parts/order-notices.js`, `app/parts/order-mail.js`, `app/parts/mail-providers.js`, `app/migrations/0009_order_notices.sql` |

The basket has no table: it lives in the visitor's browser, and `POST /api/basket` prices it from the catalogue and
checks stock on every call. `POST /api/checkout` prices it once more, holds the stock and creates a pending order.
`order-flow.js` holds the status rules, the stock hold and its release; the payment part moves orders with it.

A payment provider is an adapter in `payment-providers.js` (`createSession`, `verify`, `refund`); `payments.js` does
everything else and is the same for every provider. Only the test provider exists yet; a real one is added when a
client needs it (`docs/ecommerce.md`). Email services work the same way: an adapter in `mail-providers.js` (`send`),
and `order-notices.js` decides what to send from the order history.
