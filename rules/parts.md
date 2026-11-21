# Ready-made parts (app sites: e-commerce, booking, restaurant)

App sites run the factory's tested code. You design and place the parts; you never write their code.

## What you must not do

- Never write or edit anything under `app/`, `js/arke-parts.js`, or a page at `admin/`, `api/` or `media/`. The factory installs and replaces these files. The Worker answers `/admin`, `/api/*` and `/media/*` before any page.
- Never invent catalogue entries as page text. Products, services and menu items live in the client's admin screen; the page shows whatever is there.
- No payment, cart or booking code. Those parts arrive as factory parts in later versions.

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

The product page, basket, checkout and order result parts are added here, each with its markup, as the factory builds
them (ROADMAP 2.3 to 2.6). Until a part is listed here it does not exist: do not build it, and name what is missing in
the summary. How the pages around them look and what they hold is in `rules/products/ecommerce.md`.

## The admin screen

The client manages the catalogue and messages at `/admin`, with a password the operator sets in the panel. Do not link to it from the public pages. Do not mention it in page text.
