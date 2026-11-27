import type { AddonId } from "../panel/addons.js";

export const PRODUCT_IDS = ["showcase", "ecommerce", "booking", "restaurant"] as const;
export type ProductId = (typeof PRODUCT_IDS)[number];

export type FactoryPart = "site-kit" | "motion" | "catalog" | "cart" | "payments" | "calendar" | "menu-qr" | "admin" | "notifications" | "legal-pages";

export interface ProductModule {
  readonly id: ProductId;
  readonly name: string;
  readonly summary: string;
  readonly status: "active" | "soon";
  readonly deploy: "static" | "app";
  readonly addons: readonly AddonId[];
  readonly parts: readonly FactoryPart[];
  readonly rules: readonly string[];
}

export const PRODUCTS: Readonly<Record<ProductId, ProductModule>> = {
  showcase: {
    id: "showcase",
    name: "Tanıtım sitesi",
    summary: "İşletmeyi, hizmetlerini ve iletişim bilgilerini anlatan marka sitesi.",
    status: "active",
    deploy: "static",
    addons: ["language", "theme", "blog", "whatsapp", "booking"],
    parts: ["site-kit", "motion"],
    rules: ["rules/custom-site.md", "rules/products/showcase.md"],
  },
  ecommerce: {
    id: "ecommerce",
    name: "E-ticaret",
    summary: "Ürünler, sepet, satış metinleri ve ödeme. Önizlemede test ödemesiyle denenir; canlıya almak için müşterinin ödeme firması bağlantısı gerekir.",
    status: "active",
    deploy: "app",
    addons: ["language", "theme", "whatsapp"],
    parts: ["site-kit", "motion", "catalog", "cart", "payments", "admin", "notifications", "legal-pages"],
    rules: ["rules/custom-site.md", "rules/parts.md", "rules/products/ecommerce.md"],
  },
  booking: {
    id: "booking",
    name: "Randevu",
    summary: "Hizmetler, personel ve takvimle online randevu (kuaför, klinik, salon).",
    status: "soon",
    deploy: "app",
    addons: ["language", "theme", "whatsapp"],
    parts: ["site-kit", "motion", "catalog", "calendar", "admin", "notifications"],
    rules: ["rules/custom-site.md", "rules/parts.md"],
  },
  restaurant: {
    id: "restaurant",
    name: "Restoran ve kafe",
    summary: "Menü, masadaki QR menü, rezervasyon ve isteğe bağlı paket sipariş.",
    status: "soon",
    deploy: "app",
    addons: ["language", "theme", "whatsapp"],
    parts: ["site-kit", "motion", "catalog", "menu-qr", "calendar", "cart", "payments", "admin", "notifications", "legal-pages"],
    rules: ["rules/custom-site.md", "rules/parts.md"],
  },
};

export function productOf(business: { product?: ProductId } | null | undefined): ProductModule {
  return PRODUCTS[business?.product ?? "showcase"];
}

export function productList() {
  return PRODUCT_IDS.map((id) => {
    const p = PRODUCTS[id];
    return { id: p.id, name: p.name, summary: p.summary, status: p.status, addons: p.addons };
  });
}
