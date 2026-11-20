import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { run as realRun, type RunOptions, type RunResult } from "../lib/core/exec.js";
import { findToolAddition, reapplyToolAddition, type ToolAddition } from "./tool-additions.js";

/**
 * Updating Arke Web Studio from the panel. Two kinds of install:
 *
 *   git  installed with `git clone` (scripts/install.sh): the panel checks the remote and, on request, runs
 *        git pull --ff-only → npm ci → npm run build. Local changes stop it (nothing is overwritten); a bad update
 *        is undone with `git reset --hard <previous commit>`, which the log shows. The one exception is what agent
 *        tools such as ArkeLab add to AGENTS.md, CLAUDE.md and .mcp.json (see tool-additions.ts): those are set
 *        aside before the pull and put back on the new files.
 *   zip  installed from a release zip: the panel shows the version and the `arke-update <zip>` command.
 *
 * The new code runs after the panel is restarted. Only one update runs at a time, never during an agent job.
 */
export type Runner = (command: string, args: readonly string[], options: RunOptions) => Promise<RunResult>;

export interface UpdateStatus {
  readonly mode: "git" | "zip";
  readonly current: string;
  readonly latest: string | null;
  readonly behind: number;
  readonly dirty: boolean;
  /** Files with agent-tool additions that the update keeps (they do not make the install dirty). */
  readonly kept: readonly string[];
  readonly upstream: string | null;
  readonly checkedAt: string;
  readonly message: string;
}

export interface UpdateProgress {
  readonly running: boolean;
  readonly done: boolean;
  readonly error: string | null;
  readonly log: readonly string[];
  readonly from: string | null;
  readonly to: string | null;
  readonly previousCommit: string | null;
}

const FETCH_MS = 60_000;
const PULL_MS = 120_000;
const NPM_CI_MS = 600_000;
const BUILD_MS = 240_000;
const GIT_MS = 20_000;
/** Enough for any tracked text file; run() keeps only the tail of longer output. */
const FILE_OUTPUT_CHARS = 5_000_000;

const version = (root: string): string => {
  try {
    return (JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version?: string }).version ?? "?";
  } catch {
    return "?";
  }
};

async function git(run: Runner, root: string, args: string[], timeoutMs = GIT_MS, maxOutputChars?: number) {
  return run("git", args, { cwd: root, timeoutMs, maxOutputChars, env: { GIT_TERMINAL_PROMPT: "0" } });
}

/**
 * Changed tracked files, split into agent-tool additions (kept by the update) and anything else (which stops it).
 * Only a plain unstaged edit can be an addition; staged, deleted or renamed files always count as other changes.
 */
async function localChanges(run: Runner, root: string): Promise<{ additions: ToolAddition[]; other: string[] }> {
  const out = (await git(run, root, ["status", "--porcelain", "-z", "--untracked-files=no"], GIT_MS, FILE_OUTPUT_CHARS)).stdout;
  const additions: ToolAddition[] = [];
  const other: string[] = [];
  const entries = out.split("\0").filter(Boolean);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] ?? "";
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    if (code[0] === "R" || code[0] === "C") i++; // the source path follows as its own entry
    if (code !== " M") {
      other.push(file);
      continue;
    }
    const committed = await git(run, root, ["show", `HEAD:${file}`], GIT_MS, FILE_OUTPUT_CHARS);
    let local: string | null = null;
    try {
      local = readFileSync(path.join(root, file), "utf8");
    } catch {
      local = null;
    }
    const addition = committed.code === 0 && local !== null ? findToolAddition(file, committed.stdout, local) : null;
    if (addition) additions.push(addition);
    else other.push(file);
  }
  return { additions, other };
}

/** Where the install stands; `fetch` asks the remote (a network call). */
export async function checkForUpdate(root: string, opts: { run?: Runner; fetch?: boolean } = {}): Promise<UpdateStatus> {
  const run = opts.run ?? realRun;
  const current = version(root);
  const base = { current, latest: null, behind: 0, dirty: false, kept: [], upstream: null, checkedAt: new Date().toISOString() };
  const zip = (message: string): UpdateStatus => ({ ...base, mode: "zip", message });
  if (!existsSync(path.join(root, ".git"))) return zip("Zip ile kurulmuş: yeni sürümü arke-update <zip> ile kurun.");
  const up = await git(run, root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  if (up.code !== 0) return zip("Uzak depo bağlı değil (zip ile kurulmuş): yeni sürümü arke-update <zip> ile kurun.");
  const upstream = up.stdout.trim();
  if (opts.fetch !== false) {
    const f = await git(run, root, ["fetch", "--quiet"], FETCH_MS);
    if (f.code !== 0) return { ...base, mode: "git", upstream, message: "Uzak depoya ulaşılamadı. İnternet bağlantısını ve git girişini kontrol edin." };
  }
  const behind = Number((await git(run, root, ["rev-list", "--count", "HEAD..@{u}"])).stdout.trim()) || 0;
  const local = await localChanges(run, root);
  const dirty = local.other.length > 0;
  const kept = local.additions.map((a) => a.file);
  let latest: string | null = current;
  const pkg = await git(run, root, ["show", "@{u}:package.json"]);
  if (pkg.code === 0) {
    try {
      latest = (JSON.parse(pkg.stdout) as { version?: string }).version ?? null;
    } catch {
      latest = null;
    }
  }
  const keptNote = kept.length > 0 ? ` ArkeLab eklemeleri korunacak: ${kept.join(", ")}.` : "";
  const message = dirty
    ? `Kurulum klasöründe kaydedilmemiş değişiklikler var (${local.other.join(", ")}); güncelleme bunların üzerine yazmaz. Önce onları kaydedin ya da geri alın.`
    : behind > 0
      ? `Yeni sürüm hazır: ${latest ?? "?"} (${behind} değişiklik).${keptNote}`
      : "Arke Web Studio güncel.";
  return { ...base, mode: "git", latest, behind, dirty, kept, upstream, message };
}

/** Puts each addition back on the updated file; if the update stopped, the files are restored exactly as they were. */
function restoreAdditions(root: string, additions: readonly ToolAddition[], updated: boolean): string[] {
  const problems: string[] = [];
  for (const a of additions) {
    const target = path.join(root, a.file);
    let text: string | null = a.original;
    if (updated) {
      try {
        text = reapplyToolAddition(a, readFileSync(target, "utf8"));
      } catch {
        text = null;
      }
    }
    if (text === null) {
      // The new file cannot take the addition: keep the new file, and the old one beside it for the operator.
      writeFileSync(`${target}.local`, a.original);
      problems.push(`${a.file} (eski hâli ${a.file}.local dosyasında)`);
      continue;
    }
    writeFileSync(target, text);
  }
  return problems;
}

let progress: UpdateProgress = { running: false, done: false, error: null, log: [], from: null, to: null, previousCommit: null };

export const updateProgress = (): UpdateProgress => progress;

/** For tests. */
export function resetUpdateProgress(): void {
  progress = { running: false, done: false, error: null, log: [], from: null, to: null, previousCommit: null };
}

/**
 * Runs the update in the background (the panel polls updateProgress). Refuses zip installs, local changes and a
 * second run. Each step must pass before the next; a failed step stops with its output's last lines.
 */
export async function applyUpdate(root: string, opts: { run?: Runner } = {}): Promise<UpdateProgress> {
  const run = opts.run ?? realRun;
  if (progress.running) throw new Error("Bir güncelleme zaten sürüyor.");
  const status = await checkForUpdate(root, { run });
  if (status.mode !== "git") throw new Error(status.message);
  if (status.dirty) throw new Error(status.message);
  if (status.behind === 0) throw new Error("Arke Web Studio zaten güncel.");
  const head = (await git(run, root, ["rev-parse", "HEAD"])).stdout.trim();
  const { additions } = await localChanges(run, root);
  const log: string[] = [];
  progress = { running: true, done: false, error: null, log, from: status.current, to: status.latest, previousCommit: head || null };
  const step = async (label: string, command: string, args: string[], timeoutMs: number) => {
    log.push(`${label}…`);
    const r = await run(command, args, { cwd: root, timeoutMs, env: { GIT_TERMINAL_PROMPT: "0", npm_config_fund: "false", npm_config_audit: "false" } });
    if (r.code !== 0) throw new Error(`${label} başarısız:\n${`${r.stdout}\n${r.stderr}`.trim().split("\n").slice(-12).join("\n")}`);
  };
  void (async () => {
    try {
      if (additions.length === 0) await step("Yeni kod indiriliyor (git pull)", "git", ["pull", "--ff-only", "--quiet"], PULL_MS);
      else {
        const files = additions.map((a) => a.file);
        let updated = false;
        try {
          await step("ArkeLab eklemeleri kenara alınıyor", "git", ["checkout", "--", ...files], GIT_MS);
          await step("Yeni kod indiriliyor (git pull)", "git", ["pull", "--ff-only", "--quiet"], PULL_MS);
          updated = true;
        } finally {
          const problems = restoreAdditions(root, additions, updated);
          if (updated) log.push(`ArkeLab eklemeleri geri kondu: ${files.join(", ")}.`);
          if (problems.length > 0) log.push(`Yeni dosyaya eklenemedi, elle bakın: ${problems.join("; ")}.`);
        }
      }
      await step("Paketler kuruluyor (npm ci)", "npm", ["ci", "--no-fund", "--no-audit"], NPM_CI_MS);
      await step("Derleniyor (npm run build)", "npm", ["run", "build"], BUILD_MS);
      log.push(`Tamam: ${status.current} → ${version(root)}. Paneli yeniden başlatın (terminalde Ctrl+C, sonra arke-panel).`);
      progress = { ...progress, running: false, done: true, to: version(root), log: [...log] };
    } catch (error) {
      const lost = additions.length > 0 ? ` (bu, ${additions.map((a) => a.file).join(", ")} içindeki ArkeLab eklemelerini de siler)` : "";
      const undo = head ? ` Geri almak için: git -C "${root}" reset --hard ${head.slice(0, 12)} && npm ci && npm run build${lost}` : "";
      progress = { ...progress, running: false, done: false, error: `${(error as Error).message}${undo}`, log: [...log] };
    }
  })();
  return progress;
}
