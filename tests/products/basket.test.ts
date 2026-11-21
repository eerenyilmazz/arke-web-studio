import { describe, expect, it } from "vitest";
import { shopApp } from "./shop-env.js";

describe("basket part: the server prices and checks every line", () => {
  it("prices lines from the catalogue only, merges repeats, and never trusts the page's price", async () => {
    const { admin, basket } = await shopApp();
    const mug = (await admin("POST", "/api/admin/catalog/items", { name: "Kupa", price: 25000 })) as { id: number };
    const tee = (await admin("POST", "/api/admin/catalog/items", {
      name: "Tişört",
      price: 40000,
      variants: [
        { label: "S", stock: 5 },
        { label: "M", stock: 2, price: 45000 },
      ],
    })) as { id: number };
    const r = await basket([
      { item: mug.id, qty: 2, price: 1 },
      { item: tee.id, variant: 2, qty: 1, price: 45000 },
      { item: mug.id, qty: 1 },
    ]);
    expect(r.status).toBe(200);
    expect(r.cache).toBe("no-store");
    expect(r.body.currency).toBe("TRY");
    expect(r.body.lines.map((l) => [l.key, l.qty, l.unitPrice, l.lineTotal, l.status])).toEqual([
      [`${mug.id}:0`, 3, 25000, 75000, "price-changed"],
      [`${tee.id}:2`, 1, 45000, 45000, "ok"],
    ]);
    expect(r.body.lines[0]!.previousPrice).toBe(1);
    expect(r.body.lines[1]!.variantLabel).toBe("M");
    expect(r.body).toMatchObject({ subtotal: 120000, count: 4, changed: true, ready: true });
    expect(JSON.stringify(r.body)).not.toMatch(/stock|sku/);
  });

  it("caps a quantity at the stock, marks sold-out and gone lines, and leaves them out of the total", async () => {
    const { admin, basket } = await shopApp();
    const tee = (await admin("POST", "/api/admin/catalog/items", {
      name: "Tişört",
      price: 40000,
      variants: [
        { label: "S", stock: 0 },
        { label: "M", stock: 2 },
        { label: "L", stock: 9, active: false },
      ],
    })) as { id: number };
    const hidden = (await admin("POST", "/api/admin/catalog/items", { name: "Gizli", price: 100, active: false })) as { id: number };
    const free = (await admin("POST", "/api/admin/catalog/items", { name: "Fiyatsız" })) as { id: number };
    const last = (await admin("POST", "/api/admin/catalog/items", { name: "Son", price: 900, stock: 0 })) as { id: number };
    const r = await basket([
      { item: tee.id, variant: 1, qty: 1 },
      { item: tee.id, variant: 2, qty: 5 },
      { item: tee.id, variant: 3, qty: 1 },
      { item: tee.id, qty: 1 },
      { item: tee.id, variant: 999, qty: 1 },
      { item: hidden.id, qty: 1 },
      { item: free.id, qty: 1 },
      { item: last.id, qty: 1 },
      { item: 424242, qty: 1 },
    ]);
    expect(r.body.lines.map((l) => [l.variantLabel || l.name, l.status, l.qty])).toEqual([
      ["S", "sold-out", 1],
      ["M", "reduced", 2],
      ["Tişört", "unavailable", 1],
      ["Tişört", "unavailable", 1],
      ["Tişört", "unavailable", 1],
      ["Gizli", "unavailable", 1],
      ["Fiyatsız", "unavailable", 1],
      ["Son", "sold-out", 1],
      ["", "unavailable", 1],
    ]);
    expect(r.body).toMatchObject({ subtotal: 80000, count: 2, ready: true, changed: true });
    const none = await basket([{ item: last.id, qty: 1 }]);
    expect(none.body).toMatchObject({ currency: null, subtotal: 0, count: 0, ready: false });
    expect((await basket([])).body).toMatchObject({ lines: [], ready: false, changed: false });
  });

  it("keeps one currency per basket", async () => {
    const { admin, basket } = await shopApp();
    const a = (await admin("POST", "/api/admin/catalog/items", { name: "A", price: 1000, currency: "GBP" })) as { id: number };
    const b = (await admin("POST", "/api/admin/catalog/items", { name: "B", price: 1000, currency: "EUR" })) as { id: number };
    const r = await basket([
      { item: a.id, qty: 1 },
      { item: b.id, qty: 1 },
    ]);
    expect(r.body.currency).toBe("GBP");
    expect(r.body.lines.map((l) => l.status)).toEqual(["ok", "unavailable"]);
  });

  it("refuses malformed baskets and too many checks", async () => {
    const { basket, call } = await shopApp();
    for (const lines of [
      "x",
      [{ item: 0, qty: 1 }],
      [{ item: 1, qty: 0 }],
      [{ item: 1, qty: 100 }],
      [{ item: 1, qty: 1.5 }],
      [null],
      Array.from({ length: 51 }, (_, n) => ({ item: n + 1, qty: 1 })),
    ])
      expect((await basket(lines)).status, JSON.stringify(lines).slice(0, 40)).toBe(400);
    expect((await call("/api/basket")).status).toBe(404);
    let last = 200;
    for (let n = 0; n < 121; n++) last = (await basket([])).status;
    expect(last).toBe(429);
  });
});
