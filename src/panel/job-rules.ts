import { readFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../config.js";

/**
 * The rules every panel job carries live in rules/jobs.md, the single source (ROADMAP 1.12); prompts.ts only puts
 * them together. Each `## <key>` section is one rule whose lines are joined with single spaces; `{{name}}` is filled
 * in by the caller. A missing section or value is an error at once, never a silently shorter prompt.
 */
export const JOB_RULES_FILE = path.join("rules", "jobs.md");

const HEADING = /^## ([a-z0-9-]+)\s*$/;

/** The sections of a jobs.md text, by key. Text before the first section (the file's own notes) is left out. */
export function parseJobRules(markdown: string): Map<string, string> {
  const rules = new Map<string, string>();
  let key: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    if (key !== null) rules.set(key, lines.join(" "));
  };
  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const heading = HEADING.exec(raw);
    if (heading) {
      flush();
      key = heading[1] ?? null;
      lines = [];
    } else if (key !== null && raw.trim()) lines.push(raw.trim());
  }
  flush();
  return rules;
}

let loaded: Map<string, string> | null = null;

function rules(): Map<string, string> {
  loaded ??= parseJobRules(readFileSync(path.join(FACTORY_ROOT, JOB_RULES_FILE), "utf8"));
  return loaded;
}

/** One rule from rules/jobs.md, with its {{values}} filled in. */
export function jobRule(key: string, values: Readonly<Record<string, string>> = {}): string {
  const text = rules().get(key);
  if (text === undefined) throw new Error(`${JOB_RULES_FILE} has no "## ${key}" section.`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`${JOB_RULES_FILE}, "${key}": no value for {{${name}}}.`);
    return value;
  });
}
