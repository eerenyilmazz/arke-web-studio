import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FACTORY_ROOT } from "../src/config.js";
import { checkNoComments, commentLines, cssCommentLines, htmlCommentLines, jsCommentLines, kindOf } from "../src/lib/checks/comment-check.js";

describe("finding comments in code", () => {
  it("finds line and block comments in JavaScript, and nothing inside strings, templates or regular expressions", () => {
    expect(jsCommentLines("const a = 1; // note\n/* block */\nlet b = 2;")).toEqual([1, 2]);
    expect(jsCommentLines('const url = "https://example.com/a//b";')).toEqual([]);
    expect(jsCommentLines("const t = `see https://x.y ${a ? `//inner` : '/*'} done`;")).toEqual([]);
    expect(jsCommentLines("const re = /https?:\\/\\//g; const r2 = x.replace(/\\/\\*/g, '');")).toEqual([]);
    expect(jsCommentLines("if (a) return /\\/\\//.test(s);")).toEqual([]);
    expect(jsCommentLines("const half = total / 2; const q = a / b; // real")).toEqual([1]);
    expect(jsCommentLines("const o = { a: `${{ b: 1 }.b}` }; // x")).toEqual([1]);
  });

  it("finds CSS comments but not text inside quotes or url()", () => {
    expect(cssCommentLines('a { color: red; }\n/* x */\nb { background: url("//cdn/a.png"); content: "/* no */"; }')).toEqual([2]);
  });

  it("finds HTML comments and the comments in inline scripts and styles, and leaves JSON-LD alone", () => {
    const html = [
      "<!doctype html>",
      "<!-- page -->",
      "<style>",
      "/* s */ a{}",
      "</style>",
      '<script type="application/ld+json">{"url":"https://x.y"}</script>',
      "<script>",
      "let a = 1; // j",
      "</script>",
    ].join("\n");
    expect(htmlCommentLines(html)).toEqual([2, 4, 8]);
    expect(commentLines("<svg><!-- icon --></svg>", "html")).toEqual([1]);
    expect(kindOf("site/js/site.js")).toBe("js");
    expect(kindOf("brand/logo.svg")).toBe("html");
    expect(kindOf("img/a.png")).toBeNull();
  });

  it("reports comments in what the agent wrote, not in the factory's own kit files", () => {
    const site = mkdtempSync(path.join(os.tmpdir(), "arke-comments-"));
    const w = (rel: string, text: string) => {
      mkdirSync(path.dirname(path.join(site, rel)), { recursive: true });
      writeFileSync(path.join(site, rel), text);
    };
    w("index.html", "<!doctype html><html lang=en><title>x</title></html>");
    w("css/base.css", "/* factory */ a{}");
    w("js/motion.js", "// factory");
    w("css/site.css", "a{}");
    expect(checkNoComments(site).status).toBe("pass");
    w("css/site.css", "a{}\n/* mine */");
    const r = checkNoComments(site);
    expect(r.status).toBe("warn");
    expect(r.detail).toMatch(/css\/site\.css \(line 2\)/);
    expect(r.detail).not.toMatch(/base\.css|motion\.js/);
  });
});

const OWN_CODE = ["src", "panel", "parts", "portal", "scripts", "tests", "rules/site-kit", "rules/examples", "docs/images/demo", "docs/images/src"];
const SKIP = /(^|\/)(node_modules|dist|fonts|generated)(\/|$)/;

function files(dir: string): string[] {
  const abs = path.join(FACTORY_ROOT, dir);
  return readdirSync(abs).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (SKIP.test(rel)) return [];
    return statSync(path.join(FACTORY_ROOT, rel)).isDirectory() ? files(rel) : [rel];
  });
}

describe("the project's own code", () => {
  it("has no comments, written by people or agents", () => {
    const templates = readdirSync(path.join(FACTORY_ROOT, "templates")).flatMap((t) => [`templates/${t}/src`, `templates/${t}/scripts`]);
    const found: string[] = [];
    for (const dir of [...OWN_CODE, ...templates]) {
      try {
        statSync(path.join(FACTORY_ROOT, dir));
      } catch {
        continue;
      }
      for (const rel of files(dir)) {
        const kind = kindOf(rel);
        if (!kind || rel.endsWith(".astro")) continue;
        const lines = commentLines(readFileSync(path.join(FACTORY_ROOT, rel), "utf8"), kind);
        if (lines.length) found.push(`${rel}:${lines.join(",")}`);
      }
    }
    expect(found).toEqual([]);
  });
});
