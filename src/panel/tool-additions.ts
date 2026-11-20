/**
 * Additions that agent tools such as ArkeLab make to this install's tracked files, which the panel update keeps.
 *
 *   blocks  marked blocks in a Markdown file (AGENTS.md, CLAUDE.md…):
 *           <!-- arkelab:<name>:start --> … <!-- arkelab:<name>:end -->
 *   mcp     extra servers in .mcp.json (the factory's own servers unchanged)
 *
 * A file counts only when the addition is its whole change: without the blocks (or the extra servers) it must be the
 * committed file. Any other local change still stops the update, so nothing of the operator's is overwritten.
 */
export interface ToolAddition {
  readonly file: string;
  readonly kind: "blocks" | "mcp";
  /** The file as it was before the update, kept to put back if the update stops. */
  readonly original: string;
  /** For `mcp`: the servers the tool added (only these are put back). */
  readonly servers?: Readonly<Record<string, unknown>>;
}

const BLOCK = /<!-- arkelab:([\w-]+):start -->[\s\S]*?<!-- arkelab:\1:end -->/g;
const MCP_FILE = ".mcp.json";

const unix = (text: string): string => text.replace(/\r\n/g, "\n");
const blocksOf = (text: string): string[] => unix(text).match(BLOCK) ?? [];
const withoutBlocks = (text: string): string =>
  unix(text)
    .replace(BLOCK, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();

type McpConfig = { mcpServers?: Record<string, unknown> } & Record<string, unknown>;

function parseMcp(text: string): McpConfig | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as McpConfig) : null;
  } catch {
    return null;
  }
}

/** Key-order-independent equality for parsed JSON. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Servers in `local` that `committed` does not have, when that is the only difference; otherwise null. */
function addedServers(committed: string, local: string): Record<string, unknown> | null {
  const head = parseMcp(committed);
  const mine = parseMcp(local);
  if (!head || !mine) return null;
  const headServers = head.mcpServers ?? {};
  const added: Record<string, unknown> = {};
  const kept: Record<string, unknown> = {};
  for (const [name, server] of Object.entries(mine.mcpServers ?? {})) (name in headServers ? kept : added)[name] = server;
  if (Object.keys(added).length === 0) return null;
  const rest = { ...mine, mcpServers: kept };
  const headRest = { ...head, mcpServers: headServers };
  return sameJson(rest, headRest) ? added : null;
}

/** The tool addition in `file`, or null when its change is anything else (then the update must not run). */
export function findToolAddition(file: string, committed: string, local: string): ToolAddition | null {
  if (file === MCP_FILE) {
    const servers = addedServers(committed, local);
    return servers ? { file, kind: "mcp", original: local, servers } : null;
  }
  if (!file.endsWith(".md")) return null;
  if (blocksOf(local).length === 0) return null;
  return withoutBlocks(local) === withoutBlocks(committed) ? { file, kind: "blocks", original: local } : null;
}

/**
 * The updated file with the addition put back: the blocks at the end of the new Markdown, or the extra servers in the
 * new .mcp.json. Returns null if the new file cannot take them (e.g. .mcp.json is no longer valid JSON).
 */
export function reapplyToolAddition(addition: ToolAddition, updated: string): string | null {
  if (addition.kind === "blocks") return `${withoutBlocks(updated)}\n\n${blocksOf(addition.original).join("\n\n")}\n`;
  const next = parseMcp(updated);
  if (!next) return null;
  // The factory's own servers come from the new version; a tool's server keeps its local settings.
  return `${JSON.stringify({ ...next, mcpServers: { ...(next.mcpServers ?? {}), ...addition.servers } }, null, 2)}\n`;
}
