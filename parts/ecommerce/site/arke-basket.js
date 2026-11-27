(() => {
  "use strict";
  const KEY = "arke-basket";
  const MAX_QTY = 99;
  const MAX_LINES = 50;
  const ADDED_MS = 2500;
  const BUYABLE = new Set(["ok", "price-changed", "reduced"]);
  const lang = document.documentElement.lang || "tr";
  const tr = lang.startsWith("tr");
  const word = lang.toLowerCase() === "en-us" ? "cart" : "basket";
  const TEXT = tr
    ? {
        added: "Sepete eklendi.",
        "price-changed": "Fiyat değişti: önceki {old}, şimdi {now}.",
        reduced: "Stokta {n} adet var; adet güncellendi.",
        "sold-out": "Tükendi; siparişe eklenmez.",
        unavailable: "Artık satışta değil; siparişe eklenmez.",
        error: "Sepet şu an güncellenemedi. Lütfen tekrar deneyin.",
        full: "Sepet dolu.",
        changed: "Sepetiniz değişti; lütfen kontrol edip tekrar deneyin.",
        invalid: "Lütfen bilgilerinizi kontrol edin.",
        empty: "Sepetiniz boş.",
        busy: "Çok fazla deneme. Lütfen biraz sonra tekrar deneyin.",
        "order-error": "Sipariş oluşturulamadı. Lütfen tekrar deneyin.",
        created: "Siparişiniz oluşturuldu (No {n}).",
        "pay-error": "Ödeme şu an başlatılamadı. Lütfen biraz sonra tekrar deneyin.",
        accept: "Devam etmek için satış koşullarını onaylayın.",
        "terms-changed": "Satış koşulları güncellendi; lütfen yeniden okuyup onaylayın.",
        "terms-error": "Metin şu an yüklenemedi. Lütfen tekrar deneyin.",
        free: "Ücretsiz",
        "shipping-free": "Kargo ücretsiz",
        "shipping-fee": "Kargo {fee}",
        "shipping-over": "Kargo {fee}; {over} ve üzeri siparişlerde ücretsiz",
        days: "{n} gün",
        "ship-domestic": "Yalnızca yurt içine gönderim",
        "ship-abroad": "Yurt içi ve yurt dışına gönderim",
      }
    : {
        added: `Added to your ${word}.`,
        "price-changed": "Price changed: was {old}, now {now}.",
        reduced: "Only {n} available; quantity updated.",
        "sold-out": "Sold out; it won't be ordered.",
        unavailable: "No longer available; it won't be ordered.",
        error: `Your ${word} could not be updated. Please try again.`,
        full: `Your ${word} is full.`,
        changed: `Your ${word} has changed; please check it and try again.`,
        invalid: "Please check your details.",
        empty: `Your ${word} is empty.`,
        busy: "Too many attempts. Please try again in a moment.",
        "order-error": "The order could not be placed. Please try again.",
        created: "Your order has been placed (No. {n}).",
        "pay-error": "The payment could not be started. Please try again in a moment.",
        accept: "Please accept the terms of sale to continue.",
        "terms-changed": "The terms of sale have changed; please read and accept them again.",
        "terms-error": "The text could not be loaded. Please try again.",
        free: "Free",
        "shipping-free": "Free delivery",
        "shipping-fee": "Delivery {fee}",
        "shipping-over": "Delivery {fee}; free on orders of {over} or more",
        days: "{n} days",
        "ship-domestic": "Delivery within the country only",
        "ship-abroad": "Delivery at home and abroad",
      };

  const say = (from, key, vars = {}) =>
    String(from?.getAttribute(`data-msg-${key}`) || TEXT[key]).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));

  function money(minor, currency) {
    if (minor == null || !currency) return "";
    try {
      return new Intl.NumberFormat(lang, { style: "currency", currency }).format(minor / 100);
    } catch {
      return `${(minor / 100).toFixed(2)} ${currency}`;
    }
  }

  const whole = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  const validLine = (l) => l && whole(l.item, 1, 2e9) && (l.variant == null || whole(l.variant, 1, 2e9)) && whole(l.qty, 1, MAX_QTY);
  const sameLine = (a, b) => a.item === b.item && (a.variant ?? null) === (b.variant ?? null);

  function read() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "{}");
      return Array.isArray(v.lines) ? v.lines.filter(validLine).slice(0, MAX_LINES) : [];
    } catch {
      return [];
    }
  }

  function write(lines) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ v: 1, lines }));
    } catch {
    }
    showCount(lines);
  }

  function showCount(lines = read()) {
    const n = lines.reduce((sum, l) => sum + l.qty, 0);
    for (const el of document.querySelectorAll("[data-arke-basket-count]")) {
      el.textContent = String(n);
      el.hidden = n === 0;
    }
  }

  async function check(lines) {
    const r = await fetch("/api/basket", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ lines: lines.map((l) => ({ item: l.item, variant: l.variant ?? null, qty: l.qty, price: l.price ?? null })) }),
    });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  }

  let live = null;
  function announce(text) {
    const shown = document.querySelector("[data-arke-basket-status]");
    if (shown) {
      shown.textContent = "";
      requestAnimationFrame(() => {
        shown.textContent = text;
      });
      return;
    }
    if (!live) {
      live = document.createElement("div");
      live.setAttribute("role", "status");
      live.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
      document.body.append(live);
    }
    live.textContent = "";
    requestAnimationFrame(() => {
      live.textContent = text;
    });
  }

  async function add(button) {
    const root = button.closest("[data-item-id]");
    const item = Number(button.getAttribute("data-arke-add") || root?.getAttribute("data-item-id"));
    const select = root?.querySelector('select[data-field="variants"]');
    const variant = select?.value ? Number(select.value) : null;
    const want = { item, variant, qty: 1, price: null };
    if (!validLine(want)) return;
    const lines = read();
    const before = lines.find((l) => sameLine(l, want));
    if (!before && lines.length >= MAX_LINES) return announce(say(button, "full"));
    const next = before ? lines.map((l) => (l === before ? { ...l, qty: Math.min(MAX_QTY, l.qty + 1) } : l)) : [...lines, want];
    button.disabled = true;
    try {
      const data = await check(next);
      const got = data.lines.find((l) => sameLine(l, want));
      if (!got || !BUYABLE.has(got.status)) return announce(say(button, got?.status === "sold-out" ? "sold-out" : "unavailable"));
      write(next.map((l) => (sameLine(l, want) ? { ...l, qty: got.qty, price: got.unitPrice } : l)));
      announce(got.status === "reduced" ? say(button, "reduced", { n: got.qty }) : say(button, "added"));
      button.setAttribute("data-state", "added");
      setTimeout(() => button.removeAttribute("data-state"), ADDED_MS);
      document.dispatchEvent(new CustomEvent("arke:basket"));
    } catch {
      announce(say(button, "error"));
    } finally {
      button.disabled = false;
    }
  }

  function setQty(key, qty) {
    const lines = read();
    write(qty < 1 ? lines.filter((l) => lineKey(l) !== key) : lines.map((l) => (lineKey(l) === key ? { ...l, qty: Math.min(MAX_QTY, qty) } : l)));
    document.dispatchEvent(new CustomEvent("arke:basket"));
  }

  const lineKey = (l) => `${l.item}:${l.variant ?? 0}`;

  function fillLine(node, line, box) {
    for (const el of node.querySelectorAll("[data-field]")) {
      const f = el.getAttribute("data-field");
      if (f === "image") {
        if (line.image) {
          el.setAttribute("src", line.image);
          if (!el.getAttribute("alt")) el.setAttribute("alt", line.name);
        } else el.remove();
      } else if (f === "name") el.textContent = line.name || "";
      else if (f === "variant") {
        el.textContent = line.variantLabel || "";
        el.hidden = !line.variantLabel;
      } else if (f === "price") el.textContent = money(line.unitPrice, line.currency);
      else if (f === "total") {
        el.textContent = BUYABLE.has(line.status) ? money(line.lineTotal, line.currency) : "";
        el.hidden = !BUYABLE.has(line.status);
      } else if (f === "qty") {
        if (el.tagName === "INPUT") {
          el.value = String(line.qty);
          el.min = "0";
          el.max = String(MAX_QTY);
          el.disabled = !BUYABLE.has(line.status);
          el.addEventListener("change", () => setQty(line.key, Math.floor(Number(el.value) || 0)));
        } else el.textContent = String(line.qty);
      } else if (f === "notice") {
        el.textContent =
          line.status === "ok"
            ? ""
            : say(box, line.status, { old: money(line.previousPrice, line.currency), now: money(line.unitPrice, line.currency), n: line.qty });
        el.hidden = line.status === "ok";
      }
    }
    for (const b of node.querySelectorAll("[data-arke-remove]")) b.addEventListener("click", () => setQty(line.key, 0));
    for (const b of node.querySelectorAll("[data-arke-step]")) {
      const step = Number(b.getAttribute("data-arke-step")) || 0;
      b.disabled = !BUYABLE.has(line.status) || (step > 0 && line.qty >= MAX_QTY);
      b.addEventListener("click", () => setQty(line.key, line.qty + step));
    }
    const root = node.firstElementChild;
    if (root) root.setAttribute("data-status", line.status);
  }

  function blockCheckout(link, blocked) {
    if (blocked) link.setAttribute("aria-disabled", "true");
    else link.removeAttribute("aria-disabled");
  }

  function basketView(box) {
    const tpl = box.querySelector("template[data-arke-line]");
    if (!tpl) return null;
    const list = document.createElement("div");
    list.className = tpl.getAttribute("data-list-class") || "arke-lines";
    tpl.after(list);
    const parts = {
      list,
      empty: box.querySelector("[data-arke-empty]"),
      failed: box.querySelector("[data-arke-error]"),
      summary: box.querySelector("[data-arke-summary]"),
      checkout: [...box.querySelectorAll("[data-arke-checkout]")],
    };
    for (const link of parts.checkout)
      link.addEventListener("click", (e) => {
        if (link.getAttribute("aria-disabled") === "true") e.preventDefault();
      });
    let run = 0;
    const render = async () => {
      const mine = ++run;
      const lines = read();
      box.setAttribute("aria-busy", "true");
      let data = null;
      try {
        data = lines.length ? await check(lines) : null;
      } catch {
        if (mine !== run) return;
        box.removeAttribute("aria-busy");
        if (parts.failed) parts.failed.hidden = false;
        else announce(say(box, "error"));
        for (const link of parts.checkout) blockCheckout(link, true);
        return;
      }
      if (mine !== run) return;
      box.removeAttribute("aria-busy");
      if (parts.failed) parts.failed.hidden = true;
      const shown = data ? data.lines : [];
      list.replaceChildren(
        ...shown.map((line) => {
          const node = tpl.content.cloneNode(true);
          fillLine(node, line, box);
          return node;
        }),
      );
      if (parts.empty) parts.empty.hidden = shown.length > 0;
      if (parts.summary) {
        parts.summary.hidden = !data;
        for (const el of parts.summary.querySelectorAll("[data-field]")) {
          const f = el.getAttribute("data-field");
          if (f === "subtotal") el.textContent = data ? money(data.subtotal, data.currency) : "";
          else if (f === "delivery") el.textContent = data && data.delivery !== null ? (data.delivery ? money(data.delivery, data.currency) : say(box, "free")) : "";
          else if (f === "total") el.textContent = data ? money(data.total ?? data.subtotal, data.currency) : "";
          else if (f === "count") el.textContent = String(data?.count ?? 0);
        }
      }
      lastDelivery = data ? data.delivery : null;
      for (const link of parts.checkout) blockCheckout(link, !data?.ready || data.delivery === null);
      if (data)
        write(
          lines.map((l) => {
            const got = data.lines.find((x) => sameLine(x, l));
            return got && BUYABLE.has(got.status) ? { ...l, qty: got.qty, price: got.unitPrice } : l;
          }),
        );
    };
    return render;
  }

  const ORDER_FIELDS = ["name", "email", "phone", "line1", "line2", "city", "region", "postcode", "country", "note", "website", "invoiceCompany", "invoiceTaxOffice", "invoiceTaxNumber"];
  let lastDelivery = null;

  const REF = /^[A-Za-z0-9_-]{20,40}$/;
  const PAID = new Set(["paid", "shipped", "delivered"]);
  const POLLS = 20;
  const POLL_MS = 3000;

  function orderPage(next, ref) {
    const url = new URL(next, location.href);
    url.searchParams.set("order", ref);
    return url.href;
  }

  async function startPayment(ref, back) {
    try {
      const r = await fetch(`/api/orders/${ref}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(back && back.startsWith("/") && !back.startsWith("//") ? { return: back } : {}),
      });
      if (!r.ok) return null;
      const got = await r.json();
      return typeof got.redirectUrl === "string" ? got.redirectUrl : null;
    } catch {
      return null;
    }
  }

  function orderView(box) {
    const ref = new URLSearchParams(location.search).get("order");
    const states = [...box.querySelectorAll("[data-arke-order-state]")];
    const tpl = box.querySelector("template[data-arke-order-line]");
    const list = tpl ? document.createElement("div") : null;
    if (list) {
      list.className = tpl.getAttribute("data-list-class") || "arke-order-lines";
      tpl.after(list);
    }
    const show = (state) => {
      for (const el of states) el.hidden = el.getAttribute("data-arke-order-state") !== state;
      box.setAttribute("data-state", state);
    };
    let polls = 0;
    const load = async () => {
      if (!ref || !REF.test(ref)) return show("missing");
      box.setAttribute("aria-busy", "true");
      let r;
      try {
        r = await fetch(`/api/orders/${ref}`, { headers: { Accept: "application/json" } });
      } catch {
        r = null;
      }
      box.removeAttribute("aria-busy");
      if (r?.status === 404) return show("missing");
      if (!r?.ok) return show("error");
      const order = await r.json();
      for (const el of box.querySelectorAll("[data-field]")) {
        if (el.closest("template")) continue;
        const f = el.getAttribute("data-field");
        if (f === "number") el.textContent = String(order.number);
        else if (f === "total") el.textContent = money(order.total, order.currency);
        else if (f === "subtotal") el.textContent = money(order.subtotal, order.currency);
        else if (f === "delivery") el.textContent = order.delivery ? money(order.delivery, order.currency) : say(box, "free");
      }
      if (list)
        list.replaceChildren(
          ...order.lines.map((line) => {
            const node = tpl.content.cloneNode(true);
            for (const el of node.querySelectorAll("[data-field]")) {
              const f = el.getAttribute("data-field");
              if (f === "name") el.textContent = line.name;
              else if (f === "variant") {
                el.textContent = line.variantLabel || "";
                el.hidden = !line.variantLabel;
              } else if (f === "qty") el.textContent = String(line.qty);
              else if (f === "price") el.textContent = money(line.unitPrice, order.currency);
              else if (f === "total") el.textContent = money(line.lineTotal, order.currency);
            }
            return node;
          }),
        );
      box.setAttribute("data-status", order.status);
      show(PAID.has(order.status) ? "paid" : order.status);
      if (order.status === "pending" && polls++ < POLLS) setTimeout(load, POLL_MS);
    };
    for (const button of box.querySelectorAll("[data-arke-pay]"))
      button.addEventListener("click", async () => {
        button.disabled = true;
        const provider = REF.test(ref || "") ? await startPayment(ref, location.pathname) : null;
        if (provider) return location.assign(provider);
        button.disabled = false;
        announce(say(box, "pay-error"));
      });
    load();
  }

  const sentLines = () => read().map((l) => ({ item: l.item, variant: l.variant ?? null, qty: l.qty, price: l.price ?? null }));

  function formFields(form) {
    const data = new FormData(form);
    const body = {};
    for (const k of ORDER_FIELDS) if (data.has(k)) body[k] = String(data.get(k));
    return body;
  }

  async function legalVersion() {
    try {
      const r = await fetch("/api/legal", { headers: { Accept: "application/json" } });
      return r.ok ? (await r.json()).version : null;
    } catch {
      return null;
    }
  }

  function legalView(form, tell) {
    const view = document.querySelector("[data-arke-legal-view]");
    const body = view?.querySelector("[data-arke-legal-body]") ?? view;
    let version = null;
    const close = () => {
      if (!view) return;
      if (typeof view.close === "function" && view.open) view.close();
      else view.hidden = true;
    };
    for (const button of view?.querySelectorAll("[data-arke-legal-close]") ?? []) button.addEventListener("click", close);
    for (const link of form.querySelectorAll("[data-arke-legal-link]"))
      link.addEventListener("click", async (e) => {
        if (!view) return;
        e.preventDefault();
        const id = link.getAttribute("data-arke-legal-link");
        try {
          const r = await fetch("/api/legal/preview", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ ...formFields(form), lines: sentLines() }),
          });
          if (!r.ok) throw new Error(String(r.status));
          const got = await r.json();
          const doc = got.documents.find((d) => d.id === id);
          if (!doc) throw new Error("missing");
          version = got.version;
          body.innerHTML = doc.html;
          if (typeof view.showModal === "function") view.showModal();
          else view.hidden = false;
          body.scrollTop = 0;
        } catch {
          tell("terms-error");
        }
      });
    return { version: async () => version ?? (await legalVersion()), forget: () => (version = null) };
  }

  function checkoutForm(form) {
    const status = form.querySelector("[data-arke-form-status]");
    const tell = (key, vars) => {
      const text = typeof key === "string" && TEXT[key] ? say(form, key, vars) : String(key);
      if (status) status.textContent = text;
      else announce(text);
    };
    const legal = legalView(form, tell);
    const acceptBox = form.querySelector("[data-arke-legal-accept]");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const lines = read();
      if (!lines.length) return tell("empty");
      if (acceptBox && !acceptBox.checked) {
        acceptBox.focus();
        return tell("accept");
      }
      const body = { ...formFields(form), lines: sentLines() };
      if (Number.isInteger(lastDelivery)) body.delivery = lastDelivery;
      if (acceptBox) body.accept = (await legal.version()) ?? "";
      const button = form.querySelector('[type="submit"]');
      if (button) button.disabled = true;
      form.setAttribute("aria-busy", "true");
      try {
        const r = await fetch("/api/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body),
        });
        const got = await r.json().catch(() => ({}));
        if (r.status === 201) {
          write([]);
          document.dispatchEvent(new CustomEvent("arke:order", { detail: { ref: got.ref, number: got.number } }));
          const next = form.getAttribute("data-arke-next");
          const provider = await startPayment(got.ref, next);
          if (provider) location.assign(provider);
          else if (next) location.assign(orderPage(next, got.ref));
          else tell("created", { n: got.number });
          return;
        }
        if (r.status === 409 && !got.basket) {
          legal.forget();
          if (acceptBox) acceptBox.checked = false;
          tell("terms-changed");
        } else if (r.status === 409) {
          tell("changed");
          document.dispatchEvent(new CustomEvent("arke:basket"));
        } else if (r.status === 429) tell("busy");
        else if (r.status === 400 || r.status === 503) tell(tr && got.error ? got.error : r.status === 400 ? "invalid" : "order-error");
        else tell("order-error");
      } catch {
        tell("order-error");
      } finally {
        form.removeAttribute("aria-busy");
        if (button) button.disabled = false;
      }
    });
  }

  function shippingText(el, s, currency) {
    if (s.shippingFee === null || s.shippingFee === undefined) return "";
    if (s.shippingFee === 0) return say(el, "shipping-free");
    const fee = money(s.shippingFee, currency);
    return s.freeShippingOver ? say(el, "shipping-over", { fee, over: money(s.freeShippingOver, currency) }) : say(el, "shipping-fee", { fee });
  }

  function factText(el, s, currency) {
    const f = el.getAttribute("data-arke-shop-fact");
    if (f === "shipping") return shippingText(el, s, currency);
    if (f === "delivery-days") return s.deliveryDays ? say(el, "days", { n: s.deliveryDays }) : "";
    if (f === "return-days") return s.returnDays ? say(el, "days", { n: s.returnDays }) : "";
    if (f === "ship-to") return s.shipTo ? say(el, s.shipTo === "domestic" ? "ship-domestic" : "ship-abroad") : "";
    return "";
  }

  function showLine(el, shown) {
    const line = el.closest("[data-arke-shop-line]");
    if (line) line.hidden = !shown;
    else el.hidden = !shown;
  }

  async function shopFacts() {
    const facts = [...document.querySelectorAll("[data-arke-shop-fact]")];
    const invoices = [...document.querySelectorAll("[data-arke-invoice]")];
    if (!facts.length && !invoices.length) return;
    let s;
    try {
      const r = await fetch("/api/shop", { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error(String(r.status));
      s = await r.json();
    } catch {
      for (const el of facts) {
        el.setAttribute("data-state", "error");
        showLine(el, false);
      }
      return;
    }
    const currency = s.currency || "TRY";
    for (const el of facts) {
      const text = factText(el, s, currency);
      el.textContent = text;
      el.hidden = !text;
      el.setAttribute("data-state", text ? "ready" : "empty");
      showLine(el, Boolean(text));
    }
    for (const box of invoices) {
      box.hidden = !s.corporateInvoice;
      if ("disabled" in box) box.disabled = !s.corporateInvoice;
    }
  }

  async function legalPage(box) {
    const id = box.getAttribute("data-arke-legal");
    if (!/^[a-z][a-z-]{1,30}$/.test(id || "")) return;
    box.setAttribute("aria-busy", "true");
    try {
      const r = await fetch(`/api/legal/${id}`, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error(String(r.status));
      box.innerHTML = (await r.json()).html;
      box.setAttribute("data-state", "ready");
    } catch {
      box.setAttribute("data-state", "error");
    } finally {
      box.removeAttribute("aria-busy");
    }
  }

  const start = () => {
    showCount();
    for (const box of document.querySelectorAll("[data-arke-legal]")) legalPage(box);
    shopFacts();
    for (const form of document.querySelectorAll("form[data-arke-checkout-form]")) checkoutForm(form);
    for (const box of document.querySelectorAll("[data-arke-order]")) orderView(box);
    document.addEventListener("click", (e) => {
      const button = e.target instanceof Element ? e.target.closest("[data-arke-add]") : null;
      if (button && !button.disabled) {
        e.preventDefault();
        add(button);
      }
    });
    const views = [...document.querySelectorAll("[data-arke-basket]")].map(basketView).filter(Boolean);
    for (const render of views) render();
    document.addEventListener("arke:basket", () => {
      for (const render of views) render();
    });
    window.addEventListener("storage", (e) => {
      if (e.key !== KEY) return;
      showCount();
      for (const render of views) render();
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
