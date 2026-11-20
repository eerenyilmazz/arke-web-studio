import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const PUBLISH_DIR = ".factory/publish";
const BRAND_INTERNAL = /^brand\/(?:options(?:\/|$)|[^/]+\.(?:json|html)$)/;
const HEADERS_FILE = "_headers";
const ROBOTS_FILE = "robots.txt";
const PREVIEW_ROBOTS = "User-agent: *\nDisallow: /\n";
const SITEMAP_FILE = "sitemap.xml";
const NOT_A_PAGE = /^(?:404\.html$|brand\/|admin(?:\/|\.html$)|app\/)/;
const NOINDEX = /<meta\s[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i;
const HSTS_MAX_AGE_S = 31_536_000;

export interface PublishOptions {
  readonly target: "preview" | "production";
  readonly app: boolean;
  readonly formAction: string | null;
  readonly siteUrl?: string | null;
}

function pagePaths(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith(".html") && !NOT_A_PAGE.test(child) && !NOINDEX.test(readFileSync(path.join(dir, child), "utf8")))
        out.push(child === "index.html" ? "/" : `/${child.replace(/(^|\/)index\.html$/, "$1")}`);
    }
  };
  walk("");
  return out.sort();
}

const xmlEscape = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function addSitemap(dir: string, siteUrl: string): boolean {
  if (existsSync(path.join(dir, SITEMAP_FILE))) return false;
  const base = siteUrl.replace(/\/+$/, "");
  const urls = pagePaths(dir).map((p) => `  <url><loc>${xmlEscape(`${base}${encodeURI(p)}`)}</loc></url>`);
  if (urls.length === 0) return false;
  writeFileSync(
    path.join(dir, SITEMAP_FILE),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`,
  );
  const robots = path.join(dir, ROBOTS_FILE);
  const current = existsSync(robots) ? readFileSync(robots, "utf8") : "User-agent: *\nAllow: /\n";
  if (!/^sitemap:/im.test(current)) writeFileSync(robots, `${current.trimEnd()}\n\nSitemap: ${base}/${SITEMAP_FILE}\n`);
  return true;
}

export function contentSecurityPolicy(formAction: string | null): string {
  let formTarget = "";
  if (formAction) {
    try {
      formTarget = ` ${new URL(formAction).origin}`;
    } catch {
      formTarget = "";
    }
  }
  return [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "script-src 'self' 'unsafe-inline'",
    `form-action 'self'${formTarget}`,
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");
}

export function headersFor(opts: PublishOptions): string {
  const lines = ["/*", "  X-Content-Type-Options: nosniff", "  Referrer-Policy: strict-origin-when-cross-origin"];
  if (opts.target === "preview") lines.push("  X-Robots-Tag: noindex, nofollow");
  else lines.push(`  Strict-Transport-Security: max-age=${HSTS_MAX_AGE_S}`);
  if (!opts.app) lines.push(`  Content-Security-Policy: ${contentSecurityPolicy(opts.formAction)}`);
  return `${lines.join("\n")}\n`;
}

export function preparePublishDir(root: string, distDir: string, opts: PublishOptions): string {
  const out = path.join(root, PUBLISH_DIR);
  rmSync(out, { recursive: true, force: true });
  cpSync(distDir, out, {
    recursive: true,
    dereference: false,
    filter: (from) => !BRAND_INTERNAL.test(path.relative(distDir, from).replaceAll("\\", "/")),
  });
  const own = path.join(out, HEADERS_FILE);
  const theirs = existsSync(own) ? readFileSync(own, "utf8").trimEnd() : "";
  writeFileSync(own, `${headersFor(opts)}${theirs ? `\n${theirs}\n` : ""}`);
  if (opts.target === "preview") writeFileSync(path.join(out, ROBOTS_FILE), PREVIEW_ROBOTS);
  else if (opts.siteUrl) addSitemap(out, opts.siteUrl);
  return `./${PUBLISH_DIR}`;
}
