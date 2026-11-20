export type PrivacyLaw = "KVKK" | "UK_GDPR" | "GDPR" | "NONE";
export type Jurisdiction = "eu";

export interface PrivacyProfile {
  readonly law: PrivacyLaw;
  readonly jurisdiction: Jurisdiction | null;
  readonly retentionDays: { readonly messages: number; readonly bookings: number; readonly orders: number };
  readonly requestDays: number;
  readonly notice: string;
}

const YEAR = 365;
const BASE = { messages: YEAR, bookings: YEAR };

const PROFILES: Readonly<Record<string, PrivacyProfile>> = {
  TR: {
    law: "KVKK",
    jurisdiction: null,
    retentionDays: { ...BASE, orders: 3 * YEAR },
    requestDays: 30,
    notice: "KVKK Aydınlatma Metni",
  },
  GB: { law: "UK_GDPR", jurisdiction: "eu", retentionDays: { ...BASE, orders: 6 * YEAR }, requestDays: 30, notice: "Privacy notice" },
  IE: { law: "GDPR", jurisdiction: "eu", retentionDays: { ...BASE, orders: 6 * YEAR }, requestDays: 30, notice: "Privacy notice" },
  DE: { law: "GDPR", jurisdiction: "eu", retentionDays: { ...BASE, orders: 8 * YEAR }, requestDays: 30, notice: "Datenschutzerklärung / Privacy notice" },
  NL: { law: "GDPR", jurisdiction: "eu", retentionDays: { ...BASE, orders: 7 * YEAR }, requestDays: 30, notice: "Privacy notice" },
  US: { law: "NONE", jurisdiction: null, retentionDays: { ...BASE, orders: 6 * YEAR }, requestDays: 30, notice: "Privacy notice" },
};

export function privacyProfile(country: string | undefined): PrivacyProfile {
  return PROFILES[(country ?? "").toUpperCase()] ?? PROFILES.IE!;
}

export const LAW_NAMES: Readonly<Record<PrivacyLaw, string>> = { KVKK: "KVKK", UK_GDPR: "UK GDPR", GDPR: "GDPR", NONE: "—" };
