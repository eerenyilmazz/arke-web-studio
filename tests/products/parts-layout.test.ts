import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { installParts, PARTS_DIR, SHARED_PARTS_DIR } from "../../src/parts/install.js";
import { PRODUCT_IDS, PRODUCTS } from "../../src/products/registry.js";

function filesUnder(dir: string, prefix = ""): string[] {
  return readdirSync(path.join(dir, prefix)).flatMap((name) => {
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(path.join(dir, rel)).isDirectory() ? filesUnder(dir, rel) : [rel];
  });
}

const SHARED_PUBLISHED = [
  "app/admin.html",
  "app/migrations/0001_core.sql",
  "app/migrations/0002_catalog.sql",
  "app/migrations/0003_inbox.sql",
  "app/migrations/0004_privacy.sql",
  "app/migrations/0005_catalog_variants.sql",
  "app/parts/catalog.js",
  "app/parts/core.js",
  "app/parts/inbox.js",
  "app/worker.js",
  "site/js/arke-parts.js",
];

const PUBLISHED: Record<"ecommerce" | "booking" | "restaurant", string[]> = {
  ecommerce: [
    ...SHARED_PUBLISHED,
    "app/migrations/0006_orders.sql",
    "app/migrations/0007_payments.sql",
    "app/migrations/0008_order_tracking.sql",
    "app/migrations/0009_order_notices.sql",
    "app/migrations/0010_order_documents.sql",
    "app/migrations/0011_payment_mode.sql",
    "app/migrations/0012_shop_settings.sql",
    "app/parts/basket.js",
    "app/parts/legal-texts.js",
    "app/parts/legal.js",
    "app/parts/mail-providers.js",
    "app/parts/order-flow.js",
    "app/parts/order-mail.js",
    "app/parts/order-notices.js",
    "app/parts/orders.js",
    "app/parts/payment-providers.js",
    "app/parts/payments.js",
    "app/parts/shop-settings.js",
    "site/js/arke-basket.js",
  ].sort(),
  booking: SHARED_PUBLISHED,
  restaurant: SHARED_PUBLISHED,
};

describe("where the ready-made parts live", () => {
  for (const id of ["ecommerce", "booking", "restaurant"] as const)
    it(`installs the same files at the same paths on a ${id} site`, () => {
      const root = mkdtempSync(path.join(os.tmpdir(), `arke-parts-${id}-`));
      installParts({ root, factoryDir: path.join(root, ".factory") } as never, PRODUCTS[id]);
      const installed = filesUnder(root)
        .filter((f) => !f.startsWith(".factory/"))
        .sort();
      expect(installed).toEqual(PUBLISHED[id]);
      expect(readFileSync(path.join(root, "app", "parts", "core.js"), "utf8")).toBe(readFileSync(path.join(SHARED_PARTS_DIR, "app", "core.js"), "utf8"));
      expect(readFileSync(path.join(root, "site", "js", "arke-parts.js"), "utf8")).toBe(
        readFileSync(path.join(SHARED_PARTS_DIR, "site", "arke-parts.js"), "utf8"),
      );
    });

  it("installs a part from a kind folder only on that kind, from its own folder", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "arke-parts-basket-"));
    installParts({ root, factoryDir: path.join(root, ".factory") } as never, PRODUCTS.ecommerce);
    expect(readFileSync(path.join(root, "app", "parts", "basket.js"), "utf8")).toBe(
      readFileSync(path.join(PARTS_DIR, "ecommerce", "app", "basket.js"), "utf8"),
    );
    expect(readFileSync(path.join(root, "site", "js", "arke-basket.js"), "utf8")).toBe(
      readFileSync(path.join(PARTS_DIR, "ecommerce", "site", "arke-basket.js"), "utf8"),
    );
    expect(readFileSync(path.join(root, "app", "worker.js"), "utf8")).toContain(
      "parts: [catalog, basket, orders, shop, payments, orderNotices, notifications, legal]",
    );
    expect(PRODUCTS.restaurant.parts).toContain("cart");
  });

  it("keeps each part in shared/ or in the folder of one kind of site", () => {
    const folders = readdirSync(PARTS_DIR).filter((n) => statSync(path.join(PARTS_DIR, n)).isDirectory());
    expect(folders).toContain("shared");
    for (const f of folders) expect(["shared", ...PRODUCT_IDS], f).toContain(f);
  });

  it("numbers every migration once across all folders, because they land in one app/migrations", () => {
    const names = readdirSync(PARTS_DIR)
      .filter((n) => statSync(path.join(PARTS_DIR, n)).isDirectory())
      .flatMap((folder) => {
        const dir = path.join(PARTS_DIR, folder, "migrations");
        try {
          return readdirSync(dir).filter((n) => n.endsWith(".sql"));
        } catch {
          return [];
        }
      });
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(names.map((n) => n.slice(0, 4))).size).toBe(names.length);
  });
});
