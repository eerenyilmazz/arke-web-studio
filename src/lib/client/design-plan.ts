import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readJsonIfExists, writeJson } from "../core/files.js";
import type { ClientPaths } from "../core/paths.js";

export const PLAN_FILE = "design-plan.json";
const HISTORY_DIR = "design-plans";
const APPROVAL_FILE = "design-plan-approval.json";
const REQUIRED_FILE = "design-plan-required.json";

const text = (max: number) => z.string().trim().min(2).max(max);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a #RRGGBB colour");

export const DesignPlanSchema = z
  .object({
    concept: text(600),
    source: text(300),
    tone: z.array(text(40)).min(2).max(4),
    palette: z
      .array(z.object({ name: text(30), hex, role: text(60) }).strict())
      .min(3)
      .max(6),
    fonts: z.object({ heading: text(60), body: text(60), mono: text(60).optional() }).strict(),
    hero: text(700),
    pages: z
      .array(
        z
          .object({
            name: text(40),
            sections: z
              .array(z.object({ name: text(60), purpose: text(240) }).strict())
              .min(1)
              .max(10),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    signature: z
      .object({
        name: text(40),
        idea: text(300),
        trigger: z.enum(["load", "scroll", "hover", "pointer"]),
        beats: z
          .array(
            z.object({ atMs: z.number().int().min(0).max(6000), durationMs: z.number().int().min(80).max(4000), what: text(200), easing: text(60) }).strict(),
          )
          .min(3)
          .max(8),
        totalMs: z.number().int().min(800).max(6000),
        reducedMotion: text(200),
      })
      .strict(),
    animations: z
      .array(z.object({ name: text(40), trigger: z.enum(["load", "scroll", "hover", "pointer", "focus"]), what: text(200) }).strict())
      .max(4)
      .default([]),
    differs: text(400).optional(),
  })
  .strict();
export type DesignPlan = z.infer<typeof DesignPlanSchema>;

export type PlanState = "not-required" | "missing" | "awaiting" | "approved" | "changed";

const planPath = (p: ClientPaths) => path.join(p.root, PLAN_FILE);
const hashOf = (raw: string) => createHash("sha256").update(raw).digest("hex").slice(0, 16);

function readSafe(file: string): unknown {
  try {
    return readJsonIfExists(file);
  } catch {
    return undefined;
  }
}

export function readPlan(p: ClientPaths): DesignPlan | null {
  const raw = readSafe(planPath(p));
  const parsed = DesignPlanSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function previousPlans(p: ClientPaths): DesignPlan[] {
  const dir = path.join(p.root, HISTORY_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .map((f) => DesignPlanSchema.safeParse(readSafe(path.join(dir, f))))
    .filter((r) => r.success)
    .map((r) => r.data as DesignPlan);
}

export function savePlan(p: ClientPaths, plan: DesignPlan): void {
  const file = planPath(p);
  if (existsSync(file)) {
    const dir = path.join(p.root, HISTORY_DIR);
    mkdirSync(dir, { recursive: true });
    renameSync(file, path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
  }
  writeJson(file, plan);
  rmSync(path.join(p.factoryDir, APPROVAL_FILE), { force: true });
}

export function planRequired(p: ClientPaths): boolean {
  return existsSync(path.join(p.factoryDir, REQUIRED_FILE));
}

export function requirePlan(p: ClientPaths): void {
  if (!planRequired(p)) writeJson(path.join(p.factoryDir, REQUIRED_FILE), { since: new Date().toISOString() });
}

export function planState(p: ClientPaths): PlanState {
  if (!planRequired(p)) return "not-required";
  const file = planPath(p);
  if (!existsSync(file) || !readPlan(p)) return "missing";
  const approval = readSafe(path.join(p.factoryDir, APPROVAL_FILE)) as { hash?: string } | undefined;
  if (!approval?.hash) return "awaiting";
  return approval.hash === hashOf(readFileSync(file, "utf8")) ? "approved" : "changed";
}

export function resetPlanApproval(p: ClientPaths): void {
  rmSync(path.join(p.factoryDir, APPROVAL_FILE), { force: true });
}

export function waivePlan(p: ClientPaths): void {
  rmSync(path.join(p.factoryDir, REQUIRED_FILE), { force: true });
}

export function approvePlan(p: ClientPaths, by: string): { hash: string } {
  const file = planPath(p);
  if (!readPlan(p)) throw new Error("Onaylanacak bir tasarım planı yok.");
  const hash = hashOf(readFileSync(file, "utf8"));
  writeJson(path.join(p.factoryDir, APPROVAL_FILE), { hash, at: new Date().toISOString(), by });
  return { hash };
}

export function allowedBeforeApproval(rel: string): boolean {
  return rel.replaceAll("\\", "/") === "brand/signature.html";
}

export function planStatus(p: ClientPaths): { state: PlanState; next: string | null } {
  const state = planState(p);
  const next: Record<PlanState, string | null> = {
    "not-required": null,
    missing:
      "Before any design work: write site/brand/signature.html (the motion's live demo), then the design plan with save_design_plan, then STOP and summarise it for the operator. Write no pages.",
    awaiting: "The design plan waits for the operator's approval in the panel. Do not design or write pages; stop and say so.",
    approved: "The design plan is approved: build the site exactly to it (design-plan.json).",
    changed: "design-plan.json changed after the operator approved it. Do not build; tell the operator the plan needs approving again.",
  };
  return { state, next: next[state] };
}
