import { describe, expect, it } from "vitest";
import { findToolAddition, reapplyToolAddition } from "../src/panel/tool-additions.js";

const AGENTS = "# Agent instructions\n\nRules here.\n";
const BLOCKS =
  "<!-- arkelab:context:start -->\nRead arkelab-context.md.\n<!-- arkelab:context:end -->\n\n" +
  "<!-- arkelab:publishing-policy:start -->\n## Publishing\n- Own branch only.\n<!-- arkelab:publishing-policy:end -->";
const WITH_BLOCKS = `${AGENTS}\n${BLOCKS}\n`;

const MCP = `${JSON.stringify({ mcpServers: { "arke-web": { command: "node", args: ["dist/server.js"] } } }, null, 2)}\n`;
const MCP_WITH_ARKELAB = JSON.stringify(
  { mcpServers: { "arke-web": { command: "node", args: ["dist/server.js"] }, arkelab: { command: "node", args: ["arkelab-agent/mcp.cjs"] } } },
  null,
  4,
);

describe("agent-tool additions the panel update keeps", () => {
  it("recognises marked blocks as a Markdown file's only change, also with Windows line endings", () => {
    expect(findToolAddition("AGENTS.md", AGENTS, WITH_BLOCKS)).toMatchObject({ file: "AGENTS.md", kind: "blocks" });
    expect(findToolAddition("CLAUDE.md", "@AGENTS.md\n", `@AGENTS.md\n\n${BLOCKS}`.replace(/\n/g, "\r\n"))).not.toBeNull();
  });

  it("refuses a file with any other change, an unmarked edit, or a file type it does not know", () => {
    expect(findToolAddition("AGENTS.md", AGENTS, WITH_BLOCKS.replace("Rules here.", "My rules."))).toBeNull();
    expect(findToolAddition("AGENTS.md", AGENTS, `${AGENTS}\nA note of mine.\n`)).toBeNull();
    expect(findToolAddition("AGENTS.md", AGENTS, `${AGENTS}\n<!-- arkelab:x:start -->\nunclosed\n`)).toBeNull();
    expect(findToolAddition("src/server.ts", "a", `a\n${BLOCKS}`)).toBeNull();
  });

  it("recognises extra servers in .mcp.json, whatever the formatting, but not a changed factory server", () => {
    expect(findToolAddition(".mcp.json", MCP, MCP_WITH_ARKELAB)).toMatchObject({ kind: "mcp", servers: { arkelab: { command: "node" } } });
    const changed = MCP_WITH_ARKELAB.replace('"dist/server.js"', '"dist/other.js"');
    expect(findToolAddition(".mcp.json", MCP, changed)).toBeNull();
    expect(findToolAddition(".mcp.json", MCP, MCP.replace("node", "bun"))).toBeNull();
    expect(findToolAddition(".mcp.json", MCP, "{ not json")).toBeNull();
  });

  it("puts the blocks back once at the end of the new file, keeping the new version's own changes", () => {
    const addition = findToolAddition("AGENTS.md", AGENTS, WITH_BLOCKS);
    if (!addition) throw new Error("expected an addition");
    const updated = "# Agent instructions\n\nRules here, updated.\n\n## New section\n";
    const merged = reapplyToolAddition(addition, updated) ?? "";
    expect(merged.startsWith("# Agent instructions\n\nRules here, updated.\n\n## New section\n\n<!-- arkelab:context:start -->")).toBe(true);
    expect(merged.endsWith("<!-- arkelab:publishing-policy:end -->\n")).toBe(true);
    // Applying it again (or to a file that already has them) does not duplicate the blocks.
    expect(reapplyToolAddition(addition, merged)).toBe(merged);
  });

  it("adds only the tool's servers to the new .mcp.json; the factory's servers come from the new version", () => {
    const addition = findToolAddition(".mcp.json", MCP, MCP_WITH_ARKELAB);
    if (!addition) throw new Error("expected an addition");
    const updated = JSON.stringify({ mcpServers: { "arke-web": { command: "node", args: ["dist/mcp.js"] } } });
    expect(JSON.parse(reapplyToolAddition(addition, updated) ?? "null")).toEqual({
      mcpServers: { "arke-web": { command: "node", args: ["dist/mcp.js"] }, arkelab: { command: "node", args: ["arkelab-agent/mcp.cjs"] } },
    });
    expect(reapplyToolAddition(addition, "{ broken")).toBeNull();
  });
});
