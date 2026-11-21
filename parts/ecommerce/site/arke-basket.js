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
          else if (f === "count") el.textContent = String(data?.count ?? 0);
        }
      }
      for (const link of parts.checkout) blockCheckout(link, !data?.ready);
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

  const ORDER_FIELDS = ["name", "email", "phone", "line1", "line2", "city", "region", "postcode", "country", "note", "website"];

  function checkoutForm(form) {
    const status = form.querySelector("[data-arke-form-status]");
    const tell = (key, vars) => {
      const text = typeof key === "string" && TEXT[key] ? say(form, key, vars) : String(key);
      if (status) status.textContent = text;
      else announce(text);
    };
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const lines = read();
      if (!lines.length) return tell("empty");
      const data = new FormData(form);
      const body = { lines: lines.map((l) => ({ item: l.item, variant: l.variant ?? null, qty: l.qty, price: l.price ?? null })) };
      for (const k of ORDER_FIELDS) if (data.has(k)) body[k] = String(data.get(k));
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
          if (next) {
            const url = new URL(next, location.href);
            url.searchParams.set("order", got.ref);
            location.assign(url.href);
          } else tell("created", { n: got.number });
          return;
        }
        if (r.status === 409) {
          tell("changed");
          document.dispatchEvent(new CustomEvent("arke:basket"));
        } else if (r.status === 429) tell("busy");
        else if (r.status === 400) tell(tr && got.error ? got.error : "invalid");
        else tell("order-error");
      } catch {
        tell("order-error");
      } finally {
        form.removeAttribute("aria-busy");
        if (button) button.disabled = false;
      }
    });
  }

  const start = () => {
    showCount();
    for (const form of document.querySelectorAll("form[data-arke-checkout-form]")) checkoutForm(form);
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
