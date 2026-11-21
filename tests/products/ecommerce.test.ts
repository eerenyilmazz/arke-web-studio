import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FACTORY_ROOT } from "../../src/config.js";
import { kindNote } from "../../src/panel/api/common.js";
import { PRODUCTS } from "../../src/products/registry.js";

const read = (rel: string) => readFileSync(path.join(FACTORY_ROOT, rel), "utf8");

describe("e-commerce kind: its own page rules", () => {
  it("names rules/products/ecommerce.md to the agent on an e-commerce client", () => {
    expect(PRODUCTS.ecommerce.rules).toContain("rules/products/ecommerce.md");
    const dir = mkdtempSync(path.join(os.tmpdir(), "arke-kind-shop-"));
    writeFileSync(path.join(dir, "product.json"), JSON.stringify({ product: "ecommerce" }));
    expect(kindNote(dir)).toMatch(/rules\/products\/ecommerce\.md/);
  });

  it("covers every page of the buying path, the design rules and each market's legal pages", () => {
    const rules = read("rules/products/ecommerce.md");
    for (const page of ["index.html", "shop/index.html", "basket/index.html", "checkout/index.html", "order/index.html", "delivery/index.html", "404.html"])
      expect(rules, page).toContain(page);
    for (const heading of ["## Pages", "## What each page holds", "## Design rules for selling", "## Legal pages per market", "## Standard words"])
      expect(rules, heading).toContain(heading);
    for (const market of ["Türkiye", "United Kingdom", "Ireland and the EU", "Germany", "United States"]) expect(rules, market).toContain(`**${market}:**`);
    expect(rules).toMatch(/Mesafeli\s+Satış\s+Sözleşmesi/);
    expect(rules).toMatch(/never\s+code\s+you\s+write/);
    expect(rules).toMatch(/never\s+a\s+fake\s+"only\s+2\s+left"/);
  });

  it("is pointed to from the market rules, and the kind stays closed in the panel until the plan is done", () => {
    expect(read("rules/markets.md")).toContain("rules/products/ecommerce.md");
    expect(read("AGENTS.md")).toContain("ecommerce.md");
    expect(PRODUCTS.ecommerce.status).toBe("soon");
  });
});
