export interface SellerFacts {
  readonly name: string;
  readonly companyName: string;
  readonly companyNumber: string;
  readonly vatNumber: string;
  readonly address: string;
  readonly email: string;
  readonly phone: string;
  readonly country: string;
  readonly returnDays: number;
  readonly returnAddress: string;
  readonly returnShipping: "seller" | "buyer" | "";
  readonly returnCarrier: string;
  readonly deliveryDays: number | null;
}

export type SaleMarket = "tr" | "uk" | "eu" | "us";

export interface SaleTerms {
  readonly market: SaleMarket | null;
  readonly missing: readonly { readonly fact: string; readonly field: string }[];
  readonly duties: readonly string[];
}

const MARKETS: Readonly<Record<string, SaleMarket>> = { TR: "tr", GB: "uk", IE: "eu", US: "us" };
const MIN_RETURN_DAYS = 14;

const NEEDS: Readonly<Record<SaleMarket, readonly string[]>> = {
  tr: ["companyName", "address", "email", "phone", "registration", "returnAddress", "deliveryDays"],
  uk: ["address", "email", "returnAddress", "returnShipping", "deliveryDays"],
  eu: ["address", "email", "returnAddress", "returnShipping", "deliveryDays"],
  us: ["email", "returnShipping", "returnAddress"],
};

const FIELDS: Readonly<Record<string, string>> = {
  companyName: "legal.companyName",
  address: "legal.registeredAddress",
  email: "contact.email",
  phone: "contact.phone",
  registration: "legal.companyNumber",
  returnAddress: "shop.returnAddress",
  returnShipping: "shop.returnShipping",
  deliveryDays: "shop.deliveryDays",
};

const DUTIES: Readonly<Record<SaleMarket, readonly string[]>> = {
  tr: [
    "ETBİS'e (Elektronik Ticaret Bilgi Sistemi) kayıt: satışa başlamadan önce, işletmenin kendisi yapar.",
    "İYS (İleti Yönetim Sistemi) kaydı: kampanya e-postası veya SMS göndermeden önce gerekir.",
    "e-Arşiv veya e-Fatura: faturalar işletmenin muhasebe sisteminden kesilir; site fatura kesmez.",
    "Satış metinlerini (ön bilgilendirme, mesafeli satış sözleşmesi, cayma ve iade) yayından önce bir avukata kontrol ettirin.",
  ],
  uk: [
    "Register for VAT once taxable turnover passes the threshold; prices on the site include VAT.",
    "Pay the ICO data protection fee unless exempt.",
    "Have the terms of sale and the returns page checked by a lawyer before going live.",
  ],
  eu: [
    "Register for VAT, and for OSS when selling to other EU countries above the threshold.",
    "Have the terms of sale and the withdrawal page checked by a lawyer before going live.",
  ],
  us: ["Collect and remit sales tax where the business has nexus.", "Have the returns policy checked before going live."],
};

type Draft = Record<string, unknown>;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const int = (v: unknown, min: number, max: number): number | null => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null);

export function sellerFacts(draft: Draft): SellerFacts {
  const business = obj(draft.business);
  const legal = obj(draft.legal);
  const contact = obj(draft.contact);
  const shop = obj(draft.shop);
  const shipping = str(shop.returnShipping);
  return {
    name: str(business.name),
    companyName: str(legal.companyName),
    companyNumber: str(legal.companyNumber),
    vatNumber: str(legal.vatNumber),
    address: str(legal.registeredAddress) || str(contact.address),
    email: str(contact.email),
    phone: str(contact.phone),
    country: str(business.country).toUpperCase(),
    returnDays: int(shop.returnDays, MIN_RETURN_DAYS, 365) ?? MIN_RETURN_DAYS,
    returnAddress: str(shop.returnAddress),
    returnShipping: shipping === "seller" || shipping === "buyer" ? shipping : "",
    returnCarrier: str(shop.returnCarrier),
    deliveryDays: int(shop.deliveryDays, 1, 30),
  };
}

function has(s: SellerFacts, fact: string): boolean {
  if (fact === "registration") return Boolean(s.companyNumber || s.vatNumber);
  if (fact === "deliveryDays") return s.deliveryDays !== null;
  return Boolean(s[fact as keyof SellerFacts]);
}

export function saleTerms(draft: Draft): SaleTerms {
  const s = sellerFacts(draft);
  const market = MARKETS[s.country] ?? null;
  if (!market) return { market: null, missing: [{ fact: "market", field: "business.country" }], duties: [] };
  return {
    market,
    missing: NEEDS[market].filter((f) => !has(s, f)).map((fact) => ({ fact, field: FIELDS[fact] ?? fact })),
    duties: DUTIES[market],
  };
}
