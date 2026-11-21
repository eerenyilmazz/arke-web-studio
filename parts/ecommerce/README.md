# E-commerce parts

Parts only e-commerce sites use, built in Plan 2 (`ROADMAP.md`): cart (2.4), orders (2.5), payments (2.6). Layout and
rules: `parts/README.md`. What each part must do (payments, pricing, stock, orders): `docs/ecommerce.md`.

| Part | Files | Published at |
| --- | --- | --- |
| Basket (2.4) | `app/basket.js`, `site/arke-basket.js` | `app/parts/basket.js`, `site/js/arke-basket.js` |

The basket has no table: it lives in the visitor's browser, and `POST /api/basket` prices it from the catalogue and
checks stock on every call. Stock is held only at checkout (2.5).
