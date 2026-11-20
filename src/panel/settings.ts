import path from "node:path";
import { z } from "zod";
import type { FactoryConfig } from "../config.js";
import { readJsonIfExists, writeJson } from "../lib/core/files.js";

const FILE = ".panel-settings.json";

export const AGENT_PROVIDERS = ["claude", "codex"] as const;
export type AgentProvider = (typeof AGENT_PROVIDERS)[number];
export const JOB_GROUPS = ["design", "edit", "translate", "page"] as const;
export type JobGroup = (typeof JOB_GROUPS)[number];

const AgentRouteSchema = z
  .object({
    provider: z.enum(["", ...AGENT_PROVIDERS]).default(""),
    model: z
      .string()
      .trim()
      .max(60)
      .regex(/^[A-Za-z0-9._:-]*$/)
      .default(""),
    maxTurns: z.number().int().min(0).max(500).default(0),
    tokenCap: z.number().int().min(0).max(50_000_000).default(0),
  })
  .default({ provider: "", model: "", maxTurns: 0, tokenCap: 0 });

export const SettingsSchema = z.object({
  webResearch: z.boolean().default(true),
  panelLanguage: z.enum(["tr", "en"]).default("tr"),
  profile: z
    .object({
      name: z
        .string()
        .trim()
        .max(60)
        .transform((v) => v.replace(/[\u0000-\u001f"<>`]/g, ""))
        .default(""),
      studio: z
        .string()
        .trim()
        .max(80)
        .transform((v) => v.replace(/[\u0000-\u001f"<>`]/g, ""))
        .default(""),
    })
    .default({ name: "", studio: "" }),
  team: z
    .object({
      remote: z.string().trim().max(300).default(""),
      localOnly: z
        .array(z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/))
        .max(1000)
        .default([]),
    })
    .default({ remote: "", localOnly: [] }),
  sender: z
    .object({
      name: z.string().trim().max(80).default(""),
      email: z.string().trim().max(120).default(""),
      phone: z.string().trim().max(40).default(""),
      web: z.string().trim().max(120).default(""),
    })
    .default({ name: "", email: "", phone: "", web: "" }),
  backupDir: z.string().trim().max(400).default(""),
  budget: z
    .object({
      mode: z.enum(["economy", "balanced", "premium"]).default("balanced"),
      monthlyTokens: z.number().int().min(0).max(10_000_000_000).default(0),
    })
    .default({ mode: "balanced", monthlyTokens: 0 }),
  agents: z
    .object({
      design: AgentRouteSchema,
      edit: AgentRouteSchema,
      translate: AgentRouteSchema,
      page: AgentRouteSchema,
    })
    .partial()
    .default({}),
  profit: z
    .object({
      usdRates: z
        .object({ TRY: z.number().min(0).max(1_000_000).default(0), GBP: z.number().min(0).max(1000).default(0), EUR: z.number().min(0).max(1000).default(0) })
        .default({ TRY: 0, GBP: 0, EUR: 0 }),
      usdPerMillionUnits: z.number().min(0).max(1000).default(0),
    })
    .default({ usdRates: { TRY: 0, GBP: 0, EUR: 0 }, usdPerMillionUnits: 0 }),
});
export type Settings = z.infer<typeof SettingsSchema>;

const file = (factory: FactoryConfig) => path.join(factory.clientsRoot, FILE);

export function readSettings(factory: FactoryConfig): Settings {
  const parsed = SettingsSchema.safeParse(readJsonIfExists(file(factory)) ?? {});
  return parsed.success ? parsed.data : SettingsSchema.parse({});
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function writeSettings(factory: FactoryConfig, input: unknown): Settings {
  const current = readSettings(factory) as Record<string, unknown>;
  const patch = isPlain(input) ? input : {};
  const merged: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) merged[k] = isPlain(v) && isPlain(current[k]) ? { ...current[k], ...v } : v;
  const data = SettingsSchema.parse(merged);
  writeJson(file(factory), data);
  return data;
}

export const profileComplete = (s: Settings): boolean => s.profile.name.length > 0;
