import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FACTORY_ROOT } from "../src/config.js";
import { JOB_RULES_FILE, jobRule, parseJobRules } from "../src/panel/job-rules.js";
import { autopilotPrompt, finalPrompt, operatorLine, revisePrompt, TOOLS_NOTE } from "../src/panel/prompts.js";

const markdown = readFileSync(path.join(FACTORY_ROOT, JOB_RULES_FILE), "utf8");

describe("the rules every job carries (rules/jobs.md)", () => {
  it("joins a section's wrapped lines into one paragraph and leaves the file's own notes out", () => {
    const rules = parseJobRules("# Title\n\nNotes about the file.\n\n## one\n\nFirst line\n  second line.\r\n\n## two-b\nOnly.\n");
    expect([...rules.entries()]).toEqual([
      ["one", "First line second line."],
      ["two-b", "Only."],
    ]);
  });

  it("fills in values, and fails loudly on a missing section or value instead of a shorter prompt", () => {
    expect(operatorLine({ name: "Eren", studio: "Arke" })).toBe(
      "The operator (the person using this panel, who reads your summaries and gives approvals) is Eren of Arke; address them by name.",
    );
    expect(() => jobRule("no-such-rule")).toThrow(/has no "## no-such-rule" section/);
    expect(() => jobRule("operator")).toThrow(/no value for \{\{name\}\}/);
  });

  it("is used: every section is put into a prompt, and the prompts carry the rules word for word", () => {
    const source = readFileSync(path.join(FACTORY_ROOT, "src", "panel", "prompts.ts"), "utf8");
    for (const key of parseJobRules(markdown).keys()) expect(source, `rules/jobs.md "## ${key}" is never used`).toContain(`"${key}"`);
    // The skill rules are used through their budget mode ("skills-" + mode).
    expect(TOOLS_NOTE).toBe(jobRule("tools"));
    expect(revisePrompt("acme", "x")).toContain(jobRule("summary"));
    expect(autopilotPrompt("acme", null, { web: true })).toContain(jobRule("research-web"));
    const design = finalPrompt(autopilotPrompt("acme", null), { skills: "search", screenshots: false });
    expect(design).toContain(jobRule("skills-search"));
    expect(design).toContain(jobRule("no-screenshots"));
    expect(design).not.toContain("[[DESIGN_SKILLS]]");
  });

  it("keeps each rule one paragraph that markdown would not turn into a list or heading", () => {
    for (const [key, text] of parseJobRules(markdown)) {
      expect(text, key).not.toMatch(/ {2}|\n/);
      expect(text.length, key).toBeGreaterThan(20);
    }
  });
});
