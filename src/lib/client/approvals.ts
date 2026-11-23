import { z } from "zod";
import { FactoryError } from "../core/errors.js";
import { contentHash, dirHash, readJsonIfExists, writeJson } from "../core/files.js";

export const APPROVAL_KINDS = ["content", "visual", "production", "payment"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
const OUTPUT_APPROVALS: ReadonlySet<ApprovalKind> = new Set(["visual", "production", "payment"]);

const PaymentEvidenceSchema = z.object({ order: z.string(), provider: z.string(), setup: z.string() });
export type PaymentEvidence = z.infer<typeof PaymentEvidenceSchema>;

const ApprovalSchema = z.object({
  kind: z.enum(APPROVAL_KINDS),
  by: z.string().min(1),
  at: z.string(),
  hash: z.string(),
  distHash: z.string().optional(),
  note: z.string().optional(),
  payment: PaymentEvidenceSchema.optional(),
});
const ApprovalsFileSchema = z.object({ approvals: z.array(ApprovalSchema) });
export type Approval = z.infer<typeof ApprovalSchema>;

export function readApprovals(file: string): Approval[] {
  const raw = readJsonIfExists(file);
  if (raw === undefined) return [];
  const parsed = ApprovalsFileSchema.safeParse(raw);
  return parsed.success ? parsed.data.approvals : [];
}

export function addApproval(file: string, approval: Approval): void {
  writeJson(file, { approvals: [...readApprovals(file), approval] });
}

export interface ApprovalState {
  readonly hash: string;
  readonly valid: Record<ApprovalKind, Approval | null>;
}

export function approvalState(
  clientRoot: string,
  approvalsFile: string,
  currentDistHash: string | null = null,
  paymentSetup: string | null = null,
): ApprovalState {
  const hash = contentHash(clientRoot);
  const valid = { content: null, visual: null, production: null, payment: null } as Record<ApprovalKind, Approval | null>;
  for (const a of readApprovals(approvalsFile)) {
    if (a.hash !== hash) continue;
    if (OUTPUT_APPROVALS.has(a.kind) && (currentDistHash === null || a.distHash !== currentDistHash)) continue;
    if (a.kind === "payment" && (paymentSetup === null || a.payment?.setup !== paymentSetup)) continue;
    valid[a.kind] = a;
  }
  return { hash, valid };
}

export const SITE_APPROVAL = "site";
export function approvalTargets(arg: string): ApprovalKind[] | null {
  if (arg === SITE_APPROVAL) return ["content", "visual"];
  return (APPROVAL_KINDS as readonly string[]).includes(arg) ? [arg as ApprovalKind] : null;
}

export interface BuildPin {
  readonly hash: string;
  readonly passed: boolean;
  readonly distHash?: string;
}

export interface ApprovalPins {
  readonly hash: string;
  readonly distHash?: string;
}

export function approvalPins(kind: ApprovalKind, clientRoot: string, distDir: string, build: BuildPin | null): ApprovalPins {
  const hash = contentHash(clientRoot);
  if (!OUTPUT_APPROVALS.has(kind)) return { hash };
  if (!build || build.hash !== hash || !build.passed || !build.distHash) {
    throw new FactoryError(`Cannot approve "${kind}": there is no passing build for the current content.`, "Run build_site first.");
  }
  if (dirHash(distDir) !== build.distHash) {
    throw new FactoryError(`Cannot approve "${kind}": dist/ changed after the last build.`, "Run build_site again, then review.");
  }
  return { hash, distHash: build.distHash };
}
