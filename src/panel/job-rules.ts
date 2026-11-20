import { readFileSync } from "node:fs";
import path from "node:path";
import { FACTORY_ROOT } from "../config.js";

export const JOB_RULES_FILE = path.join("rules", "jobs.md");

const HEADING = /^## ([a-z0-9-]+)\s*$/;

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

export function jobRule(key: string, values: Readonly<Record<string, string>> = {}): string {
  const text = rules().get(key);
  if (text === undefined) throw new Error(`${JOB_RULES_FILE} has no "## ${key}" section.`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`${JOB_RULES_FILE}, "${key}": no value for {{${name}}}.`);
    return value;
  });
}
