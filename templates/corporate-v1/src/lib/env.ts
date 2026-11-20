import { readFileSync } from "node:fs";
import path from "node:path";

export function requireEnv(name: "ARKE_CLIENT_DIR" | "ARKE_OUT_DIR"): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. build_site sets it; to build by hand: ${name}=/path npm run build`);
  return path.resolve(value);
}

export function formAction(): string | null {
  const value = process.env.ARKE_FORM_ACTION;
  return value && /^https:\/\//.test(value) ? value : null;
}

export function siteUrl(): string | null {
  try {
    const raw = JSON.parse(readFileSync(path.join(requireEnv("ARKE_CLIENT_DIR"), "site.config.json"), "utf8")) as { site?: { domain?: unknown } };
    const domain = raw.site?.domain;
    return typeof domain === "string" && domain.length > 0 ? `https://${domain}` : null;
  } catch {
    return null;
  }
}
