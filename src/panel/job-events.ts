import { usageFrom, weighted } from "./budget.js";
import type { Job, JobStatus, LogLine } from "./jobs.js";

export interface JobSink {
  push(job: Job, kind: LogLine["kind"], text: string): void;
  finish(job: Job, status: JobStatus): void;
}

interface CodexEvent {
  type?: string;
  message?: string;
  item?: Record<string, unknown>;
  usage?: Record<string, unknown>;
  error?: { message?: string };
}

interface ClaudeEvent {
  type?: string;
  subtype?: string;
  message?: { id?: string; content?: unknown; usage?: unknown };
  result?: string;
  is_error?: boolean;
  num_turns?: number;
  usage?: unknown;
  total_cost_usd?: number;
}

export const PHASES = ["reading", "saving", "design", "brand", "pages", "checking"] as const;
export type Phase = (typeof PHASES)[number];

export function phaseOf(tool: string, input: unknown): Phase | null {
  const path = typeof input === "object" && input !== null ? String((input as { path?: unknown }).path ?? "") : "";
  switch (tool) {
    case "get_client_status":
    case "list_clients":
    case "read_site_file":
    case "list_site_files":
    case "Read":
    case "Glob":
    case "Grep":
    case "site_map":
    case "read_site_file_part":
      return "reading";
    case "update_client_config":
    case "save_content":
    case "save_asset":
      return "saving";
    case "generate_design_system":
    case "Skill":
    case "search_design_knowledge":
      return "design";
    case "write_site_file":
    case "delete_site_file":
    case "edit_site_file":
      return path.startsWith("brand/") ? "brand" : "pages";
    case "build_site":
      return "checking";
    default:
      return null;
  }
}

export function failureText(summary: string | undefined, subtype: unknown): string {
  const text = summary ?? "";
  if (/session limit|usage limit|rate limit|limit reached|hit your [\w-]+ limit/i.test(text)) {
    const reset = text.match(/resets\s+([^·\n]+)/i)?.[1]?.trim();
    return `Claude kullanım limitin doldu${reset ? ` (sıfırlanma: ${reset})` : ""}. Sitede bir sorun yok; yazılan dosyalar duruyor. Limit açılınca aynı düğmeye tekrar bas, agent kaldığı yerden devam eder.`;
  }
  if (subtype === "error_max_turns") return "Agent adım sınırına ulaştı. Tekrar başlatırsan yazdıklarının üstüne devam eder.";
  return `Agent işi bitiremeden durdu (teknik kod: ${typeof subtype === "string" ? subtype : "hata"}). Yazılan dosyalar duruyor; aynı düğmeye tekrar basarak kaldığı yerden devam ettirebilirsiniz.`;
}

function shortTool(name: string): string {
  return name.replace(/^mcp__arke-web__/, "");
}

function summariseInput(input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  return Object.entries(input as Record<string, unknown>)
    .map(
      ([k, v]) =>
        `${k}=${typeof v === "string" ? JSON.stringify(v.length > 40 ? `${v.slice(0, 37)}…` : v) : typeof v === "object" && v !== null ? `{${Object.keys(v).join(",")}}` : String(v)}`,
    )
    .join(", ");
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === "object" && c && "text" in c ? String((c as { text: unknown }).text) : "")).join("\n");
  return "Araç hatası";
}

function stopIfOverCap(sink: JobSink, job: Job, advice: string): void {
  if (!job.usage) return;
  job.tokens = weighted(job.usage);
  if (!job.tokenCap || job.tokens <= job.tokenCap || job.status !== "running" || !job.child) return;
  job.child.kill("SIGTERM");
  sink.push(job, "error", `Bu işin token tavanı aşıldı (${Math.round(job.tokens / 1000)}K / ${Math.round(job.tokenCap / 1000)}K), iş durduruldu. ${advice}`);
  sink.finish(job, "failed");
}

function noteToolCall(sink: JobSink, job: Job, tool: string, input: unknown): void {
  sink.push(job, "tool", `${tool}(${summariseInput(input)})`);
  const phase = phaseOf(tool, input);
  if (phase) job.phase = phase;
  if (phase === "pages" || phase === "brand") job.filesWritten = (job.filesWritten ?? 0) + 1;
  if (tool === "Skill") {
    const name = String((input as { skill?: unknown } | undefined)?.skill ?? "").slice(0, 60);
    if (name && !(job.skillsUsed ?? []).includes(name)) job.skillsUsed = [...(job.skillsUsed ?? []), name];
  }
}

export function handleCodexLine(sink: JobSink, job: Job, line: string): void {
  let event: CodexEvent;
  try {
    event = JSON.parse(line) as CodexEvent;
  } catch {
    return;
  }
  if (event.type === "item.completed" || event.type === "item.started") codexItem(sink, job, event.type, event.item ?? {});
  else if (event.type === "turn.completed") codexUsage(sink, job, event.usage);
  else if (event.type === "turn.failed" || (event.type === "error" && !/^Reconnecting/i.test(event.message ?? ""))) codexFailure(sink, job, event);
}

function codexItem(sink: JobSink, job: Job, type: "item.started" | "item.completed", item: Record<string, unknown>): void {
  const kind = String(item.type ?? "");
  if (type === "item.completed" && kind === "agent_message" && typeof item.text === "string" && item.text.trim()) {
    job.summary = item.text.trim();
    sink.push(job, "agent", job.summary);
    return;
  }
  if (kind !== "mcp_tool_call") return;
  const tool = String(item.tool ?? item.name ?? "");
  if (type === "item.started") noteToolCall(sink, job, tool, item.arguments);
  else if (item.status === "failed" || item.error) {
    const err = item.error as { message?: string } | string | undefined;
    sink.push(job, "error", typeof err === "string" ? err : (err?.message ?? `${tool} başarısız`));
  }
}

function codexUsage(sink: JobSink, job: Job, usage: Record<string, unknown> | undefined): void {
  if (!usage || !job.usage) return;
  const n = (k: string) => (typeof usage[k] === "number" ? (usage[k] as number) : 0);
  const cached = n("cached_input_tokens");
  job.usage.input += Math.max(0, n("input_tokens") - cached);
  job.usage.cacheRead += cached;
  job.usage.output += n("output_tokens");
  stopIfOverCap(sink, job, "Yazılanlar duruyor; devam için tekrar başlat.");
}

function codexFailure(sink: JobSink, job: Job, event: CodexEvent): void {
  const text = event.error?.message ?? event.message ?? "Codex hatası";
  sink.push(
    job,
    "error",
    /usage limit|rate limit|quota/i.test(text)
      ? `Codex kullanım limiti doldu. Yazılan dosyalar duruyor; limit açılınca tekrar deneyin. (${text.slice(0, 200)})`
      : text,
  );
  if (event.type === "turn.failed") sink.finish(job, "failed");
}

export function handleClaudeLine(sink: JobSink, job: Job, line: string): void {
  let event: ClaudeEvent;
  try {
    event = JSON.parse(line) as ClaudeEvent;
  } catch {
    sink.push(job, "info", line);
    return;
  }
  const blocks = Array.isArray(event.message?.content) ? (event.message.content as Array<Record<string, unknown>>) : [];
  if (event.type === "assistant") claudeAssistant(sink, job, event, blocks);
  else if (event.type === "user") {
    for (const b of blocks) if (b.type === "tool_result" && b.is_error === true) sink.push(job, "error", toolResultText(b.content));
  } else if (event.type === "result") claudeResult(sink, job, event);
}

function countUsage(sink: JobSink, job: Job, messageId: string | undefined, raw: unknown): void {
  const u = usageFrom(raw);
  if (!u || !job.usage) return;
  const seen = (job as Job & { _seen?: Set<string> })._seen ?? new Set<string>();
  (job as Job & { _seen?: Set<string> })._seen = seen;
  if (messageId) {
    if (seen.has(messageId)) return;
    seen.add(messageId);
  }
  job.usage.input += u.input;
  job.usage.output += u.output;
  job.usage.cacheRead += u.cacheRead;
  job.usage.cacheWrite += u.cacheWrite;
  stopIfOverCap(sink, job, "Yazılanlar duruyor; devam için tekrar başlat ya da Ayarlar → Kaynak Kullanımı'ndan paketi yükselt.");
}

function claudeAssistant(sink: JobSink, job: Job, event: ClaudeEvent, blocks: Array<Record<string, unknown>>): void {
  countUsage(sink, job, event.message?.id, event.message?.usage);
  for (const b of blocks) {
    if (b.type === "text" && typeof b.text === "string" && b.text.trim()) sink.push(job, "agent", b.text.trim());
    if (b.type === "tool_use") noteToolCall(sink, job, shortTool(String(b.name)), b.input);
  }
}

function claudeResult(sink: JobSink, job: Job, event: ClaudeEvent): void {
  const total = usageFrom(event.usage);
  if (total && job.usage) {
    job.usage = { ...total, ...(typeof event.total_cost_usd === "number" ? { costUsd: Math.round(event.total_cost_usd * 10000) / 10000 } : {}) };
    job.tokens = weighted(job.usage);
  }
  job.summary = typeof event.result === "string" ? event.result : undefined;
  if (job.summary) sink.push(job, "result", job.summary);
  if (event.is_error || event.subtype !== "success") {
    sink.push(job, "error", failureText(job.summary, event.subtype));
    sink.finish(job, "failed");
  }
}
