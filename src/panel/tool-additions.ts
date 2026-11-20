export interface ToolAddition {
  readonly file: string;
  readonly kind: "blocks" | "mcp";
  readonly original: string;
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

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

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

export function findToolAddition(file: string, committed: string, local: string): ToolAddition | null {
  if (file === MCP_FILE) {
    const servers = addedServers(committed, local);
    return servers ? { file, kind: "mcp", original: local, servers } : null;
  }
  if (!file.endsWith(".md")) return null;
  if (blocksOf(local).length === 0) return null;
  return withoutBlocks(local) === withoutBlocks(committed) ? { file, kind: "blocks", original: local } : null;
}

export function reapplyToolAddition(addition: ToolAddition, updated: string): string | null {
  if (addition.kind === "blocks") return `${withoutBlocks(updated)}\n\n${blocksOf(addition.original).join("\n\n")}\n`;
  const next = parseMcp(updated);
  if (!next) return null;
  return `${JSON.stringify({ ...next, mcpServers: { ...(next.mcpServers ?? {}), ...addition.servers } }, null, 2)}\n`;
}
