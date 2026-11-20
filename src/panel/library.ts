import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import type { ClientPaths } from "../lib/core/paths.js";
import { findInSite, replaceInSite } from "../lib/site/site-replace.js";
import path from "node:path";
import { z } from "zod";
import type { FactoryConfig } from "../config.js";
import { readDraftConfig } from "../lib/client/client.js";
import { BRAND_FILE, LIBRARY_SOURCE_FILE, OPTIONS_DIR, isCustom, siteDir } from "../lib/site/custom-site.js";
import { readJsonIfExists, writeJson } from "../lib/core/files.js";
import { clientPaths, safeJoin } from "../lib/core/paths.js";

const LIBRARY_DIR = "_library";
const META = "meta.json";
const PREVIEW = "preview.png";
const MIN_FORBIDDEN = 4;
const START_FILE = "start-design.json";

export const SLOT_FIELDS = {
  name: "İşletme adı",
  phone: "Telefon",
  whatsapp: "WhatsApp",
  email: "E-posta",
  address: "Adres",
  hours: "Çalışma saatleri",
  domain: "Alan adı",
  mapsUrl: "Harita bağlantısı",
  instagram: "Instagram",
  facebook: "Facebook",
} as const;
export type SlotField = keyof typeof SLOT_FIELDS;
const SLOT_KEYS = Object.keys(SLOT_FIELDS) as [SlotField, ...SlotField[]];

export const SlotSchema = z.object({ text: z.string().trim().min(2).max(300), field: z.enum(SLOT_KEYS) });
export type Slot = z.infer<typeof SlotSchema>;

export const LibraryMetaSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
  name: z.string().min(2).max(60),
  sector: z.string().max(60).default(""),
  tags: z.array(z.string().min(1).max(30)).max(8).default([]),
  sourceSlug: z.string(),
  createdAt: z.string(),
  forbidden: z.array(z.string()).default([]),
  baseForbidden: z.array(z.string()).optional(),
  slots: z.array(SlotSchema).max(40).default([]),
});
export type LibraryMeta = z.infer<typeof LibraryMetaSchema>;

export interface LibraryEntry extends LibraryMeta {
  readonly palette: Record<string, string>;
  readonly fonts: { heading?: string; body?: string } | null;
  readonly concept: string;
  readonly hasPreview: boolean;
}

const root = (factory: FactoryConfig) => path.join(factory.clientsRoot, LIBRARY_DIR);

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ı/g, "i")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "tasarim"
  );
}

function forbiddenStrings(draft: Record<string, unknown>): string[] {
  const d = draft as {
    business?: { name?: string };
    contact?: Record<string, unknown>;
    whatsapp?: { number?: string | null };
    site?: { domain?: string | null };
    social?: Record<string, unknown>;
    integrations?: { bookingUrl?: string | null };
    legal?: { companyName?: string | null; companyNumber?: string | null };
  };
  const values = [
    d.business?.name,
    d.site?.domain,
    d.whatsapp?.number,
    ...Object.values(d.contact ?? {}),
    ...Object.values(d.social ?? {}),
    d.integrations?.bookingUrl,
    d.legal?.companyName,
    d.legal?.companyNumber,
  ];
  const out = new Set<string>();
  for (const v of values) {
    if (typeof v !== "string") continue;
    const t = v
      .trim()
      .replace(/^https?:\/\/(www\.)?/i, "")
      .replace(/\/$/, "");
    if (t.length >= MIN_FORBIDDEN && !/^(google\.|maps\.|yandex\.|goo\.gl)/i.test(t)) out.add(t);
    if (/^\+\d{8,15}$/.test(t)) out.add(t.slice(-7));
  }
  return [...out];
}

type Draft = {
  business?: { name?: string };
  contact?: Record<string, unknown>;
  whatsapp?: { number?: string | null };
  site?: { domain?: string | null };
  social?: Record<string, unknown>;
};

export function slotValue(draft: Record<string, unknown>, field: SlotField): string | null {
  const d = draft as Draft;
  const v = {
    name: d.business?.name,
    phone: d.contact?.phone,
    whatsapp: d.whatsapp?.number,
    email: d.contact?.email,
    address: d.contact?.address,
    hours: d.contact?.hours,
    domain: d.site?.domain,
    mapsUrl: d.contact?.mapsUrl,
    instagram: d.social?.instagram,
    facebook: d.social?.facebook,
  }[field];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function autoSlots(draft: Record<string, unknown>): Slot[] {
  const out: Slot[] = [];
  for (const field of SLOT_KEYS) {
    const v = slotValue(draft, field);
    if (v && v.length >= 2 && !out.some((x) => x.text === v)) out.push({ text: v, field });
  }
  return out;
}

const designPaths = (factory: FactoryConfig, id: string) => ({ root: safeJoin(root(factory), id) }) as ClientPaths;

export function slotCounts(factory: FactoryConfig, id: string): number[] {
  const entry = listLibrary(factory).find((e) => e.id === id);
  if (!entry) throw new Error("Kütüphanede böyle bir tasarım yok.");
  return entry.slots.map((x) => findInSite(designPaths(factory, entry.id), x.text, { html: true }));
}

export function updateLibraryEntry(factory: FactoryConfig, id: string, input: { name?: string; tags?: string[]; slots?: unknown }): LibraryEntry {
  const entry = listLibrary(factory).find((e) => e.id === id);
  if (!entry) throw new Error("Kütüphanede böyle bir tasarım yok.");
  const parsedSlots = input.slots === undefined ? entry.slots : z.array(SlotSchema).max(40).safeParse(input.slots);
  if (!Array.isArray(parsedSlots) && !parsedSlots.success)
    throw new Error("Sabit alanlarda hata var: her satırda en az 2 karakterlik bir metin ve bir alan seçilmeli.");
  const slots = Array.isArray(parsedSlots) ? parsedSlots : parsedSlots.data;
  const { palette: _p, fonts: _f, concept: _c, hasPreview: _h, ...meta } = entry;
  const next = LibraryMetaSchema.parse({
    ...meta,
    name: input.name?.trim() || entry.name,
    tags: input.tags ? input.tags.map((t) => t.trim()).filter(Boolean) : entry.tags,
    slots,
    baseForbidden: entry.baseForbidden ?? entry.forbidden,
    forbidden: [...new Set([...(entry.baseForbidden ?? entry.forbidden), ...slots.map((x) => x.text).filter((t) => t.length >= MIN_FORBIDDEN)])],
  });
  writeJson(path.join(safeJoin(root(factory), entry.id), META), next);
  return listLibrary(factory).find((e) => e.id === id)!;
}

export function setStartDesign(factory: FactoryConfig, slug: string, id: string): void {
  if (!listLibrary(factory).some((e) => e.id === id)) throw new Error("Kütüphanede böyle bir tasarım yok.");
  writeJson(path.join(clientPaths(factory.clientsRoot, slug).factoryDir, START_FILE), { id });
}

export function readStartDesign(factory: FactoryConfig, slug: string): string | null {
  const v = readJsonIfExists(path.join(clientPaths(factory.clientsRoot, slug).factoryDir, START_FILE)) as { id?: unknown } | null;
  return typeof v?.id === "string" && listLibrary(factory).some((e) => e.id === v.id) ? v.id : null;
}

export function clearStartDesign(factory: FactoryConfig, slug: string): void {
  rmSync(path.join(clientPaths(factory.clientsRoot, slug).factoryDir, START_FILE), { force: true });
}

export function listLibrary(factory: FactoryConfig): LibraryEntry[] {
  const dir = root(factory);
  if (!existsSync(dir)) return [];
  const out: LibraryEntry[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const parsed = LibraryMetaSchema.safeParse(readJsonIfExists(path.join(dir, e.name, META)));
    if (!parsed.success) continue;
    const brand = (readJsonIfExists(path.join(dir, e.name, "site", BRAND_FILE)) ?? {}) as {
      palette?: Record<string, string>;
      fonts?: { heading?: string; body?: string };
      concept?: string;
    };
    out.push({
      ...parsed.data,
      palette: brand.palette ?? {},
      fonts: brand.fonts ?? null,
      concept: brand.concept ?? "",
      hasPreview: existsSync(path.join(dir, e.name, PREVIEW)),
    });
  }
  return out.sort((a, b) => a.sector.localeCompare(b.sector) || a.name.localeCompare(b.name));
}

export function saveToLibrary(factory: FactoryConfig, slug: string, input: { name: string; tags?: string[] }): LibraryMeta {
  const paths = clientPaths(factory.clientsRoot, slug);
  const draft = readDraftConfig(paths) as Record<string, unknown> & { template?: string; business?: { industry?: string } };
  if (!isCustom(String(draft.template ?? ""))) throw new Error("Sadece serbest tasarımlı siteler kütüphaneye kaydedilebilir.");
  const src = siteDir(paths);
  if (!existsSync(path.join(src, "index.html"))) throw new Error("Bu müşterinin henüz yazılmış bir sitesi yok.");
  let id = slugify(input.name);
  for (let i = 2; existsSync(path.join(root(factory), id)); i++) id = `${slugify(input.name)}-${i}`;
  const meta = LibraryMetaSchema.parse({
    id,
    name: input.name.trim(),
    sector: draft.business?.industry ?? "",
    tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
    sourceSlug: slug,
    createdAt: new Date().toISOString(),
    forbidden: forbiddenStrings(draft),
    baseForbidden: forbiddenStrings(draft),
    slots: autoSlots(draft),
  });
  const dest = safeJoin(root(factory), id);
  mkdirSync(dest, { recursive: true });
  cpSync(src, path.join(dest, "site"), {
    recursive: true,
    filter: (p) => {
      const rel = path.relative(src, p).split(path.sep).join("/");
      return rel !== "brand/logo.svg" && rel !== OPTIONS_DIR && !rel.startsWith(`${OPTIONS_DIR}/`);
    },
  });
  const shot = path.join(paths.factoryDir, "shots", "masaustu.png");
  if (existsSync(shot)) cpSync(shot, path.join(dest, PREVIEW));
  writeJson(path.join(dest, META), meta);
  return meta;
}

export function libraryPreview(factory: FactoryConfig, id: string): string | null {
  const entry = listLibrary(factory).find((e) => e.id === id);
  if (!entry) return null;
  const f = path.join(safeJoin(root(factory), entry.id), PREVIEW);
  return existsSync(f) ? f : null;
}

export function deleteFromLibrary(factory: FactoryConfig, id: string): void {
  const entry = listLibrary(factory).find((e) => e.id === id);
  if (!entry) throw new Error("Kütüphanede böyle bir tasarım yok.");
  rmSync(safeJoin(root(factory), entry.id), { recursive: true, force: true });
}

export interface FilledSlot {
  readonly field: SlotField;
  readonly label: string;
  readonly count: number;
}

export interface ApplyResult {
  readonly entry: LibraryEntry;
  readonly filled: FilledSlot[];
  readonly missing: string[];
}

const jsonEscape = (s: string) => JSON.stringify(s).slice(1, -1);

export function applyLibraryDesign(factory: FactoryConfig, slug: string, id: string): ApplyResult {
  const entry = listLibrary(factory).find((e) => e.id === id);
  if (!entry) throw new Error("Kütüphanede böyle bir tasarım yok.");
  if (entry.sourceSlug === slug) throw new Error("Bu tasarım zaten bu müşteriden kaydedildi.");
  const paths = clientPaths(factory.clientsRoot, slug);
  const dest = siteDir(paths);
  rmSync(dest, { recursive: true, force: true });
  cpSync(path.join(safeJoin(root(factory), entry.id), "site"), dest, { recursive: true });

  const draft = readDraftConfig(paths) as Record<string, unknown>;
  const pairs: Array<{ from: string; to: string; field: SlotField }> = [];
  const missing = new Set<string>();
  for (const x of entry.slots) {
    const to = slotValue(draft, x.field);
    if (!to) {
      missing.add(SLOT_FIELDS[x.field]);
      continue;
    }
    if (to === x.text) continue;
    pairs.push({ from: x.text, to, field: x.field });
    if (/^\+\d{8,15}$/.test(x.text) && /^\+\d{8,15}$/.test(to)) pairs.push({ from: x.text.slice(1), to: to.slice(1), field: x.field });
  }
  pairs.sort((a, b) => b.from.length - a.from.length);
  const counts = new Map<SlotField, number>();
  const add = (field: SlotField, n: number) => counts.set(field, (counts.get(field) ?? 0) + n);
  const isJson = (rel: string) => rel.endsWith(".json");
  const a = replaceInSite(
    paths,
    pairs.map((p) => [p.from, p.to] as const),
    { html: true, files: (rel) => !isJson(rel) },
  );
  const b = replaceInSite(
    paths,
    pairs.map((p) => [jsonEscape(p.from), jsonEscape(p.to)] as const),
    { files: isJson },
  );
  pairs.forEach((p, i) => add(p.field, (a.counts[i] ?? 0) + (b.counts[i] ?? 0)));
  const filled = [...counts].filter(([, n]) => n > 0).map(([field, count]) => ({ field, label: SLOT_FIELDS[field], count }));

  const own = SLOT_KEYS.map((f) => slotValue(draft, f)).filter((v): v is string => Boolean(v));
  const sourceNow = (() => {
    try {
      return forbiddenStrings(readDraftConfig(clientPaths(factory.clientsRoot, entry.sourceSlug)));
    } catch {
      return [];
    }
  })();
  const forbidden = [...new Set([...entry.forbidden, ...sourceNow])].filter((t) => !own.some((v) => v.includes(t)));
  writeJson(path.join(paths.factoryDir, LIBRARY_SOURCE_FILE), {
    id: entry.id,
    name: entry.name,
    sourceSlug: entry.sourceSlug,
    forbidden,
    at: new Date().toISOString(),
  });
  return { entry, filled, missing: [...missing] };
}
