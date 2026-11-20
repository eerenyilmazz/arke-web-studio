import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentEnv, claudeArgs, codexArgs, defaultMaxTurns, serverEnvFrom } from "./agent-permissions.js";
import { emptyUsage, PACKAGE_LABELS, weighted, type AgentPolicy, type Usage } from "./budget.js";
import { handleClaudeLine, handleCodexLine, type JobSink, type Phase } from "./job-events.js";

/*
 * Jobs are long-running work started from the panel: agent runs (Claude Code in headless mode) and
 * factory tasks such as build and deploy. One job runs at a time, so two writers never touch the same
 * client folder, and the operator sees a single live log.
 *
 * This file runs jobs and keeps their records. What an agent may do and how its process starts is in
 * agent-permissions.ts; how its output becomes log lines, phases and token counts is in job-events.ts.
 */

export {
  AGENT_ALLOWED_TOOLS,
  AGENT_DENIED_READS,
  AGENT_DENIED_TOOLS,
  agentEnv,
  CODEX_DISABLED_FEATURES,
  claudeArgs,
  codexArgs,
  MAX_AUTOPILOT_TURNS,
  WEB_TOOLS,
} from "./agent-permissions.js";
export { failureText, PHASES, type Phase, phaseOf } from "./job-events.js";

export type JobStatus = "running" | "succeeded" | "failed" | "cancelled";

export interface LogLine {
  readonly at: string;
  readonly kind: "info" | "agent" | "tool" | "result" | "error";
  readonly text: string;
}

export interface Job {
  /** Who started it (the computer's user name), so records stay attributable when more people use the factory. */
  readonly by?: string;
  /** Which agent ran it (agent jobs only). */
  provider?: "claude" | "codex";
  readonly id: string;
  readonly slug: string;
  readonly kind: string;
  readonly title: string;
  /** What the operator asked for, shown as their message in the conversation. */
  readonly request?: string;
  readonly startedAt: string;
  status: JobStatus;
  endedAt?: string;
  log: LogLine[];
  summary?: string;
  /** Plain-language stage of an agent job, worked out from the tools it calls (see phaseOf). */
  phase?: Phase;
  /** Site files written so far (custom sites). */
  filesWritten?: number;
  /** Design skills the agent loaded (Skill tool), shown in the panel. */
  skillsUsed?: string[];
  /** Budget used so far (agent jobs): Claude's own token counts, plus the model and the cap that applied. */
  usage?: Usage;
  tokens?: number;
  model?: string;
  mode?: string;
  tokenCap?: number;
  /** Not serialised. */
  child?: ChildProcess;
}

const MAX_LOG_LINES = 2000;
const MAX_TEXT = 4000;

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

/** What is kept of a finished job (the full log is not): enough to show it in the conversation later. */
export interface JobRecord {
  readonly id: string;
  readonly by?: string;
  readonly kind: string;
  readonly title: string;
  readonly request?: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly status: JobStatus;
  readonly summary?: string;
  readonly tools: string[];
  readonly errors: string[];
  readonly usage?: Usage;
  readonly tokens?: number;
  readonly model?: string;
  readonly mode?: string;
  readonly provider?: "claude" | "codex";
}

const MAX_RECORD_ERRORS = 5;

export function toRecord(job: Job): JobRecord {
  return {
    id: job.id,
    kind: job.kind,
    title: job.title,
    ...(job.request ? { request: job.request } : {}),
    startedAt: job.startedAt,
    endedAt: job.endedAt ?? new Date().toISOString(),
    status: job.status,
    ...(job.summary ? { summary: job.summary } : {}),
    tools: job.log.filter((l) => l.kind === "tool").map((l) => l.text.split("(")[0] ?? l.text),
    errors: job.log
      .filter((l) => l.kind === "error")
      .map((l) => l.text)
      .slice(-MAX_RECORD_ERRORS),
    ...(job.usage ? { usage: job.usage, tokens: job.tokens ?? weighted(job.usage), model: job.model, mode: job.mode } : {}),
    ...(job.provider ? { provider: job.provider } : {}),
    ...(job.by ? { by: job.by } : {}),
  };
}

export class JobRunner {
  private readonly jobs = new Map<string, Job>();
  /** The log and the job's end, as the event handlers (job-events.ts) see them. */
  private readonly sink: JobSink = {
    push: (job, kind, text) => this.push(job, kind, text),
    finish: (job, status) => this.finish(job, status),
  };

  constructor(
    private readonly factoryRoot: string,
    private readonly spawn: SpawnFn = nodeSpawn,
    private readonly claudeBin: string = process.env.ARKE_CLAUDE_BIN ?? "claude",
    /** Called once when a job ends (used to keep the conversation history in the client folder). */
    private readonly onFinish: (slug: string, record: JobRecord) => void = () => {
      /* nothing to do unless the panel passes a hook */
    },
    /** Read at the start of every job, so the setting applies from the next job on. */
    private readonly webResearch: () => boolean = () => false,
    private readonly readDirs: readonly string[] = [],
    private readonly codexBin: string = process.env.ARKE_CODEX_BIN ?? "codex",
  ) {}

  running(): Job | undefined {
    return [...this.jobs.values()].find((j) => j.status === "running");
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  list(slug?: string): Job[] {
    return [...this.jobs.values()].filter((j) => !slug || j.slug === slug).reverse();
  }

  private create(slug: string, kind: string, title: string, request?: string): Job {
    const active = this.running();
    if (active) throw new Error(`Şu an başka bir iş çalışıyor: "${active.title}" (${active.slug}). Bitmesini bekleyin.`);
    const job: Job = {
      id: randomUUID(),
      slug,
      kind,
      title,
      ...(request ? { request } : {}),
      by: os.userInfo().username,
      startedAt: new Date().toISOString(),
      status: "running",
      log: [],
    };
    this.jobs.set(job.id, job);
    return job;
  }

  private push(job: Job, kind: LogLine["kind"], text: string): void {
    job.log.push({ at: new Date().toISOString(), kind, text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text });
    if (job.log.length > MAX_LOG_LINES) job.log.splice(0, job.log.length - MAX_LOG_LINES);
  }

  private finish(job: Job, status: JobStatus): void {
    if (job.status !== "running") return;
    job.status = status;
    job.endedAt = new Date().toISOString();
    delete job.child;
    try {
      this.onFinish(job.slug, toRecord(job));
    } catch (error) {
      console.error("[panel] could not save job history:", error);
    }
  }

  /** Runs a factory function (build, deploy…) as a job. */
  startTask(slug: string, kind: string, title: string, fn: (log: (text: string) => void) => Promise<string>, request?: string): Job {
    const job = this.create(slug, kind, title, request);
    fn((text) => this.push(job, "info", text))
      .then((summary) => {
        job.summary = summary;
        this.push(job, "result", summary);
        this.finish(job, "succeeded");
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        job.summary = message;
        this.push(job, "error", message);
        this.finish(job, "failed");
      });
    return job;
  }

  /** Runs Claude Code headless in the factory folder with the restricted tool set. */
  startAgent(slug: string, kind: string, title: string, prompt: string, request?: string, policy?: AgentPolicy): Job {
    const job = this.create(slug, kind, title, request);
    job.usage = emptyUsage();
    job.tokens = 0;
    if (policy) {
      job.model = policy.model;
      job.mode = policy.mode;
      job.tokenCap = policy.tokenCap;
    }
    const codex = policy?.provider === "codex";
    job.provider = codex ? "codex" : "claude";
    const engine = codex ? "Codex" : "Claude Code";
    this.push(
      job,
      "info",
      `Agent başlatıldı: ${engine} (sadece arke-web araçları; shell ve dosya düzenleme kapalı)${policy ? ` · ${PACKAGE_LABELS[policy.mode]} paket, ${policy.model || "varsayılan model"}, en fazla ${Math.round(policy.tokenCap / 1000)}K token` : ""}.`,
    );
    let child: ChildProcess;
    let workDir: string | null = null;
    try {
      const web = policy ? policy.research : this.webResearch();
      if (codex) {
        // An empty folder as Codex's workspace: nothing to read there, nothing it may write.
        workDir = mkdtempSync(path.join(os.tmpdir(), "arke-codex-"));
        const args = codexArgs({ factoryRoot: this.factoryRoot, workDir, model: policy?.model || undefined, web, serverEnv: serverEnvFrom(process.env) });
        child = this.spawn(this.codexBin, args, { cwd: workDir, env: agentEnv(process.env), stdio: ["pipe", "pipe", "pipe"] });
      } else {
        const turns = policy?.maxTurns ?? defaultMaxTurns(kind);
        const args = [...claudeArgs(turns, web, this.readDirs), ...(policy ? ["--model", policy.model] : [])];
        child = this.spawn(this.claudeBin, args, { cwd: this.factoryRoot, env: agentEnv(process.env), stdio: ["pipe", "pipe", "pipe"] });
      }
    } catch (error) {
      this.push(job, "error", `${engine} başlatılamadı: ${(error as Error).message}`);
      this.finish(job, "failed");
      return job;
    }
    const cleanup = () => {
      if (workDir) rmSync(workDir, { recursive: true, force: true });
    };
    job.child = child;

    let buffer = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) codex ? handleCodexLine(this.sink, job, line) : handleClaudeLine(this.sink, job, line);
      }
    });
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    child.on("error", (error) => {
      cleanup();
      this.push(
        job,
        "error",
        codex
          ? `Codex çalıştırılamadı (${error.message}). WSL içinde "codex" kurulu ve giriş yapılmış mı? (npm i -g @openai/codex, sonra codex login)`
          : `Claude Code çalıştırılamadı (${error.message}). WSL içinde "claude" kurulu mu?`,
      );
      this.finish(job, "failed");
    });
    child.on("close", (code) => {
      cleanup();
      if (job.status !== "running") return;
      if (code === 0) this.finish(job, "succeeded");
      else {
        this.push(job, "error", `Agent ${code} koduyla bitti.${stderr ? `\n${stderr}` : ""}`);
        this.finish(job, "failed");
      }
    });
    child.stdin?.end(prompt);
    return job;
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status !== "running" || !job.child) return false;
    job.child.kill("SIGTERM");
    this.push(job, "info", "İptal edildi.");
    this.finish(job, "cancelled");
    return true;
  }
}

export function serialiseJob(job: Job, since = 0): Omit<Job, "child" | "log"> & { log: LogLine[]; logTotal: number } {
  const { child: _child, log, ...rest } = job;
  return { ...rest, log: log.slice(since), logTotal: log.length };
}
