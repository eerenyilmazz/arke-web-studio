// Hızlı Düzenleme → Hizmetler: the services and prices, added, edited, removed and reordered.
import { h, ICON, svg } from "./core.js";
import { editorShell, submitEdit } from "./edit-core.js";
import { actionBar } from "./ui-kit.js";

const MAX_SERVICES = 12; // src/panel/api/edit.ts MAX_SERVICES

export const servicesOf = (d) => d.content?.[d.defaultLocale]?.services || [];

// ---------------------------------------------------------------- services

const normService = (x) => ({ title: (x.title || "").trim(), price: (x.price || "").trim(), description: (x.description || "").trim() });

export function servicesEditor(d, back) {
  const slug = d.status.slug;
  const original = servicesOf(d).map(normService);
  const list = h("ol", { class: "svc-list" });
  const count = h("span", { class: "muted small" });
  const addBtn = h("button", { class: "btn btn-sm", type: "button" }, svg(ICON.plus, 15, 2), "Hizmet Ekle");
  const read = () =>
    [...list.children].map((li) => {
      const [t, p] = li.querySelectorAll("input");
      return normService({ title: t.value, price: p.value, description: li.querySelector("textarea").value });
    });
  const bar = actionBar({
    applyLabel: "Hizmetleri Uygula",
    onApply: (btn) => submitEdit(slug, "services", { services: read().filter((x) => x.title) }, btn),
    onReset: () => {
      list.replaceChildren();
      (original.length ? original : [undefined]).forEach((x) => addRow(x));
      refresh();
    },
  });
  const refresh = () => {
    const items = read();
    let blank = false;
    [...list.children].forEach((li, i) => {
      const x = items[i];
      const bad = !x.title && Boolean(x.price || x.description);
      blank ||= bad;
      li.querySelector("input").setAttribute("aria-invalid", String(bad));
      li.querySelector(".svc-no").textContent = String(i + 1);
      li.querySelector(".svc-up").disabled = i === 0;
      li.querySelector(".svc-down").disabled = i === items.length - 1;
    });
    const kept = items.filter((x) => x.title);
    count.textContent = `${kept.length} / ${MAX_SERVICES} hizmet`;
    addBtn.disabled = items.length >= MAX_SERVICES;
    const changed = blank || JSON.stringify(kept) !== JSON.stringify(original);
    const problem = blank ? "Adı boş bir satır var" : kept.length === 0 ? "En az bir hizmet gerekli" : "";
    bar.set(changed ? Math.max(1, diffCount(kept, original)) : 0, changed ? problem : "");
  };
  const move = (li, dir) => {
    const to = dir < 0 ? li.previousElementSibling : li.nextElementSibling?.nextElementSibling;
    if (dir < 0 && !to) return;
    list.insertBefore(li, to || null);
    refresh();
    li.querySelector(dir < 0 ? ".svc-up" : ".svc-down").focus();
  };
  let dragging = null;
  const addRow = (x = { title: "", price: "", description: "" }) => {
    const desc = h("textarea", { rows: 2, maxlength: 300, placeholder: "Kısa açıklama (isteğe bağlı)", "aria-label": "Açıklama" });
    desc.value = x.description || "";
    const li = h(
      "li",
      { class: "svc-item", draggable: "true" },
      h(
        "div",
        { class: "svc-order" },
        h("span", { class: "svc-grip", "aria-hidden": "true" }, svg(ICON.grip, 16, 2.4)),
        h("span", { class: "svc-no", "aria-hidden": "true" }),
      ),
      h(
        "div",
        { class: "svc-fields" },
        h(
          "div",
          { class: "svc-line" },
          h("input", { type: "text", placeholder: "Hizmet adı", value: x.title || "", maxlength: 60, "aria-label": "Hizmet adı", class: "svc-title" }),
          h("input", { type: "text", placeholder: "Fiyat (ör. 400 TL)", value: x.price || "", maxlength: 40, "aria-label": "Fiyat", class: "svc-price" }),
        ),
        desc,
      ),
      h(
        "div",
        { class: "svc-tools" },
        h(
          "button",
          { class: "icon-btn svc-up", type: "button", "aria-label": "Yukarı taşı", title: "Yukarı taşı", onclick: () => move(li, -1) },
          svg(ICON.up, 15, 2),
        ),
        h(
          "button",
          { class: "icon-btn svc-down", type: "button", "aria-label": "Aşağı taşı", title: "Aşağı taşı", onclick: () => move(li, 1) },
          svg(ICON.down, 15, 2),
        ),
        h(
          "button",
          {
            class: "icon-btn svc-del",
            type: "button",
            "aria-label": "Satırı sil",
            title: "Satırı sil",
            onclick: () => {
              li.remove();
              if (!list.children.length) addRow();
              refresh();
            },
          },
          svg(ICON.trash, 15, 2),
        ),
      ),
    );
    li.addEventListener("input", refresh);
    li.addEventListener("dragstart", (e) => {
      if (e.target.closest("input, textarea")) return e.preventDefault();
      dragging = li;
      li.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    li.addEventListener("dragend", () => {
      li.classList.remove("dragging");
      dragging = null;
      refresh();
    });
    li.addEventListener("dragover", (e) => {
      if (!dragging || dragging === li) return;
      e.preventDefault();
      const after = e.clientY > li.getBoundingClientRect().top + li.offsetHeight / 2;
      list.insertBefore(dragging, after ? li.nextElementSibling : li);
    });
    list.append(li);
    return li;
  };
  addBtn.addEventListener("click", () => {
    addRow().querySelector("input").focus();
    refresh();
  });
  (original.length ? original : [undefined]).forEach((x) => addRow(x));
  refresh();
  return editorShell({
    title: "Hizmetler ve Fiyatlar",
    note: "Sitede bu sırayla gösterilir. Sürükleyerek ya da oklarla sıralayın; fiyatı boş bırakılan hizmet fiyatsız görünür.",
    back,
    body: h("div", { class: "stack-sm" }, h("div", { class: "qe-toolbar" }, count, addBtn), list),
    bar: bar.el,
  });
}

/** How many rows differ (added, removed, edited or moved), for the counter in the bar. */
function diffCount(a, b) {
  let n = Math.abs(a.length - b.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) n++;
  return n;
}
