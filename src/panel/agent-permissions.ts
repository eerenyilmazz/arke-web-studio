import path from "node:path";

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
  "Skill",
] as const;
export const AGENT_DENIED_TOOLS = ["Bash", "Edit", "Write", "NotebookEdit", "Task", "mcp__arke-web__deploy", "mcp__arke-web__create_client"] as const;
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
export const WEB_TOOLS = ["WebSearch", "WebFetch"] as const;
const MAX_AGENT_TURNS = 120;
export const MAX_AUTOPILOT_TURNS = 300;
const LONG_JOBS: ReadonlySet<string> = new Set(["create-site", "upgrade-template", "concepts", "choose-concept", "redesign"]);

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
    "--setting-sources",
    "project,local",
    "--allowedTools",
    [...AGENT_ALLOWED_TOOLS, ...(web ? WEB_TOOLS : [])].join(","),
    "--disallowedTools",
    [...AGENT_DENIED_TOOLS, ...AGENT_DENIED_READS, ...(web ? [] : WEB_TOOLS)].join(","),
    ...readDirs.flatMap((d) => ["--add-dir", d]),
  ];
}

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

const toml = (v: string) => JSON.stringify(v);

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

export function serverEnvFrom(parent: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["ARKE_CLIENTS_ROOT", "ARKE_INBOX_DIR", "ARKE_TEMPLATES_DIR", "ARKE_FORM_ACTION", "ARKE_BROWSER", "ARKE_SCREENSHOTS"]) {
    const v = parent[k];
    if (v) out[k] = v;
  }
  out.ARKE_NO_ACCOUNTS = "1";
  return out;
}

export function agentEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const secret = (k: string) => k.startsWith("ARKE_CF_") || k.startsWith("CLOUDFLARE_") || k === "ARKE_ACCOUNTS_DIR";
  for (const [k, v] of Object.entries(parent)) if (!secret(k)) env[k] = v;
  env.ARKE_NO_ACCOUNTS = "1";
  return env;
}
