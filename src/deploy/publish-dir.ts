import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * What Cloudflare receives. dist/ stays exactly what was built and approved (its hash is checked before every
 * publish); this copy only leaves out the factory's working files and adds the rules a published site needs:
 * - brand/brand.json, brand/signature.html and brand/options/ are for the operator, not visitors
 *   (brand/logo.svg and other images stay: pages use them);
 * - a preview is never indexed (X-Robots-Tag and a robots.txt that disallows everything);
 * - security headers on every response, and on a static site a Content-Security-Policy that matches what the
 *   build checks already allow (own files, inline styles and scripts, the form's address);
 * - a sitemap for a live site that has none yet: a site built before its address was known (no site.domain)
 *   gets one here, as soon as the address is known (see PublishOptions.siteUrl).
 */

export const PUBLISH_DIR = ".factory/publish";
const BRAND_INTERNAL = /^brand\/(?:options(?:\/|$)|[^/]+\.(?:json|html)$)/;
const HEADERS_FILE = "_headers";
const ROBOTS_FILE = "robots.txt";
const PREVIEW_ROBOTS = "User-agent: *\nDisallow: /\n";
const SITEMAP_FILE = "sitemap.xml";
/** Never in a sitemap: the error page, the operator's brand files, an app site's admin screen and parts. */
const NOT_A_PAGE = /^(?:404\.html$|brand\/|admin(?:\/|\.html$)|app\/)/;
const NOINDEX = /<meta\s[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i;
const HSTS_MAX_AGE_S = 31_536_000; // one year

export interface PublishOptions {
  readonly target: "preview" | "production";
  /** App sites run their own Worker code; their responses get no CSP from here. */
  readonly app: boolean;
  /** The contact form's address (ARKE_FORM_ACTION or the client's own), allowed as a form target. */
  readonly formAction: string | null;
  /**
   * The live site's address (https://<domain>, or its workers.dev address once a production publish has shown it).
   * With it, a live site without a sitemap.xml gets one; null when the address is not known yet.
   */
  readonly siteUrl?: string | null;
}

/** Every page of the published copy as a URL path ("/", "/about/", "/en/contact.html"), sorted. */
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

/**
 * Adds sitemap.xml (and its line in robots.txt) to a published copy that has no sitemap. A sitemap the site already
 * has is left exactly as it is. Returns whether one was added.
 */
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
    // Google Fonts stay allowed for a site built while Google could not be reached (the build then warns).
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
  // No frame rules: the client's review page shows the site in a frame.
  if (!opts.app) lines.push(`  Content-Security-Policy: ${contentSecurityPolicy(opts.formAction)}`);
  return `${lines.join("\n")}\n`;
}

/** Fills <client>/.factory/publish from dist/ and returns the path wrangler's config points at ("./…"). */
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
