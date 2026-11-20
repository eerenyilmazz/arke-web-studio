import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { FactoryConfig } from "../config.js";
import { readDraftConfig } from "../lib/client/client.js";
import { readJsonIfExists, writeJson } from "../lib/core/files.js";
import { clientPaths, safeJoin } from "../lib/core/paths.js";
import * as tools from "../tools.js";

const STALE_FILE = "brand-stale.json";

function hashFile(file: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

export function logoFile(factory: FactoryConfig, slug: string): string | null {
  const paths = clientPaths(factory.clientsRoot, slug);
  const logo = (readDraftConfig(paths) as { brand?: { logo?: string | null } }).brand?.logo;
  if (!logo) return null;
  try {
    const f = safeJoin(paths.root, logo);
    return existsSync(f) ? f : null;
  } catch {
    return null;
  }
}

export interface LogoOwner {
  readonly slug: string;
  readonly name: string;
}

export function logoUsedElsewhere(factory: FactoryConfig, slug: string, file: string): LogoOwner | null {
  const hash = hashFile(file);
  if (!hash) return null;
  for (const c of tools.listClients(factory).clients) {
    if (c.slug === slug || c.stage === "unreadable") continue;
    const other = logoFile(factory, c.slug);
    if (other && hashFile(other) === hash) return { slug: c.slug, name: "name" in c && c.name ? c.name : c.slug };
  }
  return null;
}

export function sharedLogo(factory: FactoryConfig, slug: string): LogoOwner | null {
  const own = logoFile(factory, slug);
  return own ? logoUsedElsewhere(factory, slug, own) : null;
}

const staleFile = (factory: FactoryConfig, slug: string) => path.join(clientPaths(factory.clientsRoot, slug).factoryDir, STALE_FILE);

export function markBrandStale(factory: FactoryConfig, slug: string, logo: string): void {
  const paths = clientPaths(factory.clientsRoot, slug);
  if (!existsSync(path.join(paths.root, "site", "brand", "brand.json"))) return;
  writeJson(staleFile(factory, slug), { logo, at: new Date().toISOString() });
}

export function readBrandStale(factory: FactoryConfig, slug: string): { logo: string; at: string } | null {
  return (readJsonIfExists(staleFile(factory, slug)) as { logo: string; at: string } | null) ?? null;
}

export function clearBrandStale(factory: FactoryConfig, slug: string): void {
  rmSync(staleFile(factory, slug), { force: true });
}
