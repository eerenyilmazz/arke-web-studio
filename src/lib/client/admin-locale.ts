export type AdminLang = "tr" | "en";

const LOCALES: Readonly<Record<string, string>> = { TR: "tr-TR", GB: "en-GB", IE: "en-IE", US: "en-US", DE: "de-DE", NL: "nl-NL" };

export function adminLocale(country: string | undefined): { lang: AdminLang; locale: string } {
  const c = (country ?? "").toUpperCase();
  return { lang: c === "TR" ? "tr" : "en", locale: LOCALES[c] ?? "en-GB" };
}
