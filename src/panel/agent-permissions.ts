import path from "node:path";

/*
 * What an agent job may do, and how its process is started: the allowed and denied tools, the files it must never
 * read, the command-line arguments for Claude Code and Codex, and an environment without any account secret.
 * The job runner (jobs.ts) uses these; tests check them directly.
 */

/** The only tools an agent job may use. No shell, no file edits, no deploy, no new clients. */
export const AGENT_ALLOWED_TOOLS = [
  "mcp__arke-web__get_client_status",
  "mcp__arke-web__list_clients",
  "mcp__arke-web__update_client_config",
  "mcp__arke-web__save_content",
  "mcp__arke-web__save_asset",
  "mcp__arke-web__generate_design_system",
  "mcp__arke-web__build_site",
  "mcp__arke-web__list_site_files",
  "mcp__arke-web__read_site_file",
  "mcp__arke-web__write_site_file",
  "mcp__arke-web__delete_site_file",
  "mcp__arke-web__edit_site_file",
  "mcp__arke-web__site_map",
  "mcp__arke-web__read_site_file_part",
  "mcp__arke-web__search_design_knowledge",
  "mcp__arke-web__save_research_notes",
  "mcp__arke-web__save_design_plan",
  // No bare "Read", "Grep" or "Glob" here: a bare name allows reading ANY file on the machine. Without it, Claude
  // Code lets these read-only tools work without a prompt only in the working directory (the factory) and the
  // --add-dir folders (clients, inbox); anything else is refused in a headless run.
  // Design skills in .claude/skills (impeccable, taste-skill, animate, UI UX Pro Max): instructions only. Their scripts
  // would need Bash, which stays denied below.
  "Skill",
] as const;
export const AGENT_DENIED_TOOLS = ["Bash", "Edit", "Write", "NotebookEdit", "Task", "mcp__arke-web__deploy", "mcp__arke-web__create_client"] as const;
/**
 * Secrets the agent must never read, even if a client text or a web page tells it to (prompt injection): process
 * environments (the panel's holds the Cloudflare tokens), keys, shell profiles where tokens may be exported,
 * tool credentials and .env files. Explicit denies, on top of the folder limit above.
 */
export const AGENT_DENIED_READS = [
  "Read(//proc/**)",
  "Read(//sys/**)",
  "Read(~/.ssh/**)",
  "Read(~/.gnupg/**)",
  "Read(~/.aws/**)",
  "Read(~/.docker/**)",
  "Read(~/.claude/**)",
  "Read(~/.config/**)",
  "Read(~/.wrangler/**)",
  "Read(~/.bashrc)",
  "Read(~/.bash_profile)",
  "Read(~/.profile)",
  "Read(~/.zshrc)",
  "Read(~/.zprofile)",
  "Read(~/.netrc)",
  "Read(~/.npmrc)",
  "Read(~/.git-credentials)",
  "Read(~/.gitconfig)",
  "Read(**/.env)",
  "Read(**/.env.*)",
  "Read(**/.dev.vars)",
] as const;
/** Web research tools: allowed only while the "İnternet araştırması" setting is on, denied otherwise. */
export const WEB_TOOLS = ["WebSearch", "WebFetch"] as const;
/** Change requests on a custom site may touch several files and rebuild. */
const MAX_AGENT_TURNS = 120;
/** "Prepare site" runs answers, design, content and build in one job, so it needs more turns. */
/** Custom sites (brand + every page written by hand) need many more tool calls than filling a template. */
export const MAX_AUTOPILOT_TURNS = 300;
/** Jobs that may design and write a whole site. */
const LONG_JOBS: ReadonlySet<string> = new Set(["create-site", "upgrade-template", "concepts", "choose-concept", "redesign"]);

/** The turn limit for a kind of job without its own (policy) limit: long jobs get more, others Claude's default here. */
export function defaultMaxTurns(kind: string): number | undefined {
  return LONG_JOBS.has(kind) ? MAX_AUTOPILOT_TURNS : undefined;
}

export function claudeArgs(maxTurns: number = MAX_AGENT_TURNS, web = false, readDirs: readonly string[] = []): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--max-turns",
    String(maxTurns),
    "--mcp-config",
    ".mcp.json",
    "--strict-mcp-config",
    // Only the factory's own settings (.claude/settings.json + settings.local.json): hooks, permissions and plugins
    // from the operator's user settings (~/.claude, e.g. a code-graph tool's PreToolUse hooks) never run in an agent job.
    "--setting-sources",
    "project,local",
    "--allowedTools",
    [...AGENT_ALLOWED_TOOLS, ...(web ? WEB_TOOLS : [])].join(","),
    "--disallowedTools",
    [...AGENT_DENIED_TOOLS, ...AGENT_DENIED_READS, ...(web ? [] : WEB_TOOLS)].join(","),
    // Client folders and the inbox, so Read can open logos, uploads and screenshots (writing stays denied).
    ...readDirs.flatMap((d) => ["--add-dir", d]),
  ];
}

/**
 * Codex features that would widen what the agent can do beyond the arke-web tools: a shell (reading any file),
 * browsers and computer use (network, the desktop), apps, plugins, hooks, sub-agents, image generation. All off.
 * The list is kept explicit (not "everything but"), so a new Codex version cannot silently turn on less.
 */
export const CODEX_DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "unified_exec_tty",
  "shell_snapshot",
  "write_stdin_approval",
  "browser_use",
  "browser_use_external",
  "browser_use_full_cdp_access",
  "browser_annotation_api",
  "in_app_browser",
  "computer_use",
  "in_app_local_automation",
  "apps",
  "plugins",
  "remote_plugin",
  "plugin_sharing",
  "hooks",
  "multi_agent",
  "image_generation",
  "realtime_conversation",
  "skill_mcp_dependency_install",
  "tool_suggest",
  "workspace_dependencies",
  "worktrees",
  "goals",
] as const;

/** TOML string for a -c override (JSON strings are valid TOML basic strings). */
const toml = (v: string) => JSON.stringify(v);

/**
 * `codex exec` with the same boundaries as the Claude jobs: read-only sandbox, never asks, no shell or browser
 * features, only the arke-web MCP server (given here, user config ignored), no web search unless asked.
 * It runs in an empty working folder, so even its read-only workspace holds nothing.
 */
export function codexArgs(opts: { factoryRoot: string; workDir: string; model?: string; web?: boolean; serverEnv?: Record<string, string> }): string[] {
  const server = path.join(opts.factoryRoot, "dist", "server.js");
  const envPairs = Object.entries(opts.serverEnv ?? {}).flatMap(([k, v]) => ["-c", `mcp_servers.arke-web.env.${k}=${toml(v)}`]);
  return [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "-s",
    "read-only",
    "-c",
    `approval_policy=${toml("never")}`,
    "-C",
    opts.workDir,
    ...CODEX_DISABLED_FEATURES.flatMap((f) => ["--disable", f]),
    "-c",
    `mcp_servers.arke-web.command=${toml(process.execPath)}`,
    "-c",
    `mcp_servers.arke-web.args=[${toml(server)}]`,
    ...envPairs,
    ...(opts.web ? ["--search"] : []),
    ...(opts.model ? ["-m", opts.model] : []),
    "-",
  ];
}

/** Factory paths the MCP server needs, when the panel was started with overrides (ARKE_CLIENTS_ROOT…). */
export function serverEnvFrom(parent: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["ARKE_CLIENTS_ROOT", "ARKE_INBOX_DIR", "ARKE_TEMPLATES_DIR", "ARKE_FORM_ACTION", "ARKE_BROWSER", "ARKE_SCREENSHOTS"]) {
    const v = parent[k];
    if (v) out[k] = v;
  }
  out.ARKE_NO_ACCOUNTS = "1"; // the MCP server Codex starts never reads the person's saved accounts
  return out;
}

/**
 * The agent never needs Cloudflare credentials (it cannot deploy): they are removed from its environment, and
 * ARKE_NO_ACCOUNTS=1 keeps its processes (and the MCP server it starts) from reading the accounts saved in the panel.
 */
export function agentEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // The factory's Cloudflare variables and wrangler's own (CLOUDFLARE_API_TOKEN…), should either be set.
  const secret = (k: string) => k.startsWith("ARKE_CF_") || k.startsWith("CLOUDFLARE_") || k === "ARKE_ACCOUNTS_DIR";
  for (const [k, v] of Object.entries(parent)) if (!secret(k)) env[k] = v;
  env.ARKE_NO_ACCOUNTS = "1";
  return env;
}
