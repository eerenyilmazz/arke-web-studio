import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { CheckResult } from "./quality.js";

export type CodeKind = "js" | "css" | "html";

const REGEX_CAN_START = /[(,=:[!&|?{};+\-*%<>~^]$/;
const KEYWORD_BEFORE_REGEX = /\b(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;

function regexAllowed(before: string): boolean {
  const trimmed = before.trimEnd();
  return trimmed === "" || REGEX_CAN_START.test(trimmed) || KEYWORD_BEFORE_REGEX.test(trimmed);
}

export function jsCommentLines(code: string): number[] {
  const lines: number[] = [];
  const lineAt = (i: number) => code.slice(0, i).split("\n").length;
  let i = 0;
  const braces: number[] = [];
  const template = (from: number): number => {
    let j = from;
    while (j < code.length) {
      if (code[j] === "\\") j += 2;
      else if (code[j] === "`") return j + 1;
      else if (code[j] === "$" && code[j + 1] === "{") {
        braces.push(0);
        return j + 2;
      } else j++;
    }
    return j;
  };
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === "/" && next === "/") {
      lines.push(lineAt(i));
      const end = code.indexOf("\n", i);
      i = end === -1 ? code.length : end;
      continue;
    }
    if (ch === "/" && next === "*") {
      lines.push(lineAt(i));
      const end = code.indexOf("*/", i + 2);
      i = end === -1 ? code.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i++;
      while (i < code.length && code[i] !== ch && code[i] !== "\n") i += code[i] === "\\" ? 2 : 1;
      i++;
      continue;
    }
    if (ch === "`") {
      i = template(i + 1);
      continue;
    }
    if (ch === "}" && braces.length > 0 && braces[braces.length - 1] === 0) {
      braces.pop();
      i = template(i + 1);
      continue;
    }
    if (ch === "{" && braces.length > 0) braces[braces.length - 1]!++;
    if (ch === "}" && braces.length > 0) braces[braces.length - 1]!--;
    if (ch === "/" && regexAllowed(code.slice(Math.max(0, i - 12), i))) {
      i++;
      let inClass = false;
      while (i < code.length && code[i] !== "\n") {
        if (code[i] === "\\") i += 2;
        else if (code[i] === "[") (inClass = true), i++;
        else if (code[i] === "]") (inClass = false), i++;
        else if (code[i] === "/" && !inClass) break;
        else i++;
      }
      i++;
      continue;
    }
    i++;
  }
  return lines;
}

export function cssCommentLines(code: string): number[] {
  const lines: number[] = [];
  let quote: string | null = null;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "/" && code[i + 1] === "*") {
      lines.push(code.slice(0, i).split("\n").length);
      const end = code.indexOf("*/", i + 2);
      i = end === -1 ? code.length : end + 1;
    }
  }
  return lines;
}

export function htmlCommentLines(html: string): number[] {
  const lines: number[] = [];
  const lineAt = (i: number) => html.slice(0, i).split("\n").length;
  const blocks = [...html.matchAll(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/gi)];
  const inside = (i: number) => blocks.some((m) => i > m.index && i < m.index + m[0].length);
  for (const m of html.matchAll(/<!--/g)) if (!inside(m.index)) lines.push(lineAt(m.index));
  for (const b of blocks) {
    if (/type=["']application\/ld\+json/i.test(b[2] ?? "")) continue;
    const start = lineAt(b.index + b[0].indexOf(">") + 1) - 1;
    const found = b[1]!.toLowerCase() === "style" ? cssCommentLines(b[3] ?? "") : jsCommentLines(b[3] ?? "");
    lines.push(...found.map((l) => l + start));
  }
  return lines.sort((a, b) => a - b);
}

export function commentLines(code: string, kind: CodeKind): number[] {
  return kind === "js" ? jsCommentLines(code) : kind === "css" ? cssCommentLines(code) : htmlCommentLines(code);
}

export function kindOf(file: string): CodeKind | null {
  if (/\.(?:[cm]?js|ts)$/.test(file)) return "js";
  if (file.endsWith(".css")) return "css";
  if (/\.(?:html|svg)$/.test(file)) return "html";
  return null;
}

const FACTORY_FILES = new Set(["css/base.css", "js/kit.js", "js/motion.js", "js/arke-parts.js", "js/arke-basket.js"]);

function siteFiles(dir: string, prefix = ""): string[] {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) return rel === "fonts" ? [] : siteFiles(dir, rel);
    return [rel];
  });
}

export function checkNoComments(siteDir: string): CheckResult {
  const name = "No comments in the site's code";
  if (!existsSync(siteDir)) return { name, status: "skip", detail: "No site files." };
  const found: string[] = [];
  for (const rel of siteFiles(siteDir)) {
    const kind = kindOf(rel);
    if (!kind || FACTORY_FILES.has(rel)) continue;
    const lines = commentLines(readFileSync(path.join(siteDir, rel), "utf8"), kind);
    if (lines.length) found.push(`${rel} (line ${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""})`);
  }
  return found.length
    ? {
        name,
        status: "warn",
        detail: `Comments in ${found.slice(0, 8).join("; ")}${found.length > 8 ? ` (+${found.length - 8} more files)` : ""}. Remove them: the site's code has no comments.`,
      }
    : { name, status: "pass", detail: "No comments in HTML, CSS, JS or SVG written for this site." };
}
