import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error
import catalog from "../parts/app/catalog.js";
// @ts-expect-error
import { createApp } from "../parts/app/core.js";
// @ts-expect-error
import inbox from "../parts/app/inbox.js";
import { FACTORY_ROOT } from "../src/config.js";
import { requirePlan } from "../src/lib/client/design-plan.js";
import { clientPaths } from "../src/lib/core/paths.js";
import { ensureBaseKit } from "../src/lib/site/custom-site.js";
import { hashAdminPassword, PARTS_DIR } from "../src/parts/install.js";
import * as tools from "../src/tools.js";
import { type Browser, findBrowser, KEY, launchBrowser, type Page, startPanel } from "../tests/e2e/harness.js";
import { tempFactory } from "../tests/helpers.js";

const IMAGES = path.join(FACTORY_ROOT, "docs", "images");
const DEMO = path.join(IMAGES, "demo");
const SOURCES = path.join(IMAGES, "src");
const SCALE = 2;
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

interface DemoClient {
  slug: string;
  businessName: string;
  industry: string;
  country: string;
  business: Record<string, unknown>;
}
const data = JSON.parse(readFileSync(path.join(DEMO, "clients.json"), "utf8")) as {
  operator: { name: string; studio: string };
  clients: DemoClient[];
  hollin: { config: Record<string, unknown>; content: Record<string, unknown>; plan: Record<string, unknown> };
  northgate: { plan: Record<string, unknown> };
};

const only = (process.env.ARKE_IMAGES_ONLY ?? "").split(",").filter(Boolean);
const wanted = (name: string) => only.length === 0 || only.some((o) => name.startsWith(o));
const shots = new Map<string, string>();

function siteFiles(dir: string, prefix = ""): Array<[string, string]> {
  return readdirSync(dir).flatMap((name) => {
    const abs = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(abs).isDirectory() ? siteFiles(abs, rel) : [[rel, readFileSync(abs, "utf8")] as [string, string]];
  });
}

async function api(base: string, method: string, p: string, body?: unknown): Promise<unknown> {
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { Cookie: `arke_panel=${KEY}`, Origin: base, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await r.json()) as unknown;
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(json)}`);
  return json;
}

async function seed(factory: ReturnType<typeof tempFactory>, base: string): Promise<void> {
  await api(base, "PUT", "/api/settings", { panelLanguage: "en", profile: { name: data.operator.name, studio: data.operator.studio } });
  for (const c of data.clients) {
    await api(base, "POST", "/api/clients", { businessName: c.businessName, slug: c.slug, industry: c.industry, hostingModel: "managed", country: c.country });
    await api(base, "PUT", `/api/clients/${c.slug}/business`, c.business);
  }
  tools.updateClientConfig(factory, { slug: "hollin", patch: data.hollin.config });
  tools.saveContent(factory, { slug: "hollin", locale: "en", content: data.hollin.content });
  for (const slug of ["hollin", "northgate"]) requirePlan(clientPaths(factory.clientsRoot, slug));
  const hollinSite = siteFiles(path.join(DEMO, "hollin", "site"));
  const signature = hollinSite.find(([rel]) => rel === "brand/signature.html")?.[1] ?? "";
  tools.writeSiteFileTool(factory, { slug: "hollin", path: "brand/signature.html", content: signature });
  tools.saveDesignPlanTool(factory, { slug: "hollin", plan: data.hollin.plan });
  await api(base, "POST", "/api/clients/hollin/design-plan/approve", {});
  for (const [rel, content] of hollinSite) tools.writeSiteFileTool(factory, { slug: "hollin", path: rel, content });
  ensureBaseKit(clientPaths(factory.clientsRoot, "hollin"), path.join(FACTORY_ROOT, "rules", "site-kit", "base.css"));
  const build = await tools.buildSite(factory, { slug: "hollin" });
  for (const c of build.checks.filter((x) => x.status !== "pass")) console.log(`  ${c.status}: ${c.name}: ${c.detail}`);
  if (!build.passed) throw new Error("the demo site does not pass its checks");
  tools.writeSiteFileTool(factory, {
    slug: "northgate",
    path: "brand/signature.html",
    content: readFileSync(path.join(DEMO, "northgate", "signature.html"), "utf8"),
  });
  tools.saveDesignPlanTool(factory, { slug: "northgate", plan: data.northgate.plan });
}

async function open(browser: Browser, base: string, hash: string, theme: Theme, viewport: { width: number; height: number }): Promise<Page> {
  const page = await browser.newPage({ viewport, deviceScaleFactor: SCALE });
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("arke-theme", t);
      localStorage.setItem("arke-lang", "en");
    } catch {}
  }, theme);
  await page.goto(`${base}/login?key=${KEY}`);
  await page.goto(`${base}/${hash}`);
  await page.waitForSelector("#view h1");
  await page.waitForTimeout(800);
  return page;
}

async function settle(page: Page): Promise<void> {
  for (const frame of page.frames()) await frame.waitForLoadState("load").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2600);
}

const DESKTOP = { width: 1440, height: 900 };
const TALL = { width: 1440, height: 2600 };
const PHONE = { width: 390, height: 844 };

interface Shot {
  name: string;
  hash: string;
  viewport: { width: number; height: number };
  act?: (p: Page) => Promise<void>;
  crop?: string;
  maxHeight?: number;
  keep: boolean;
}

const PANEL_SHOTS: Shot[] = [
  { name: "panel-client", hash: "#/musteri/hollin/duzenle", viewport: DESKTOP, keep: true },
  { name: "panel-plan", hash: "#/musteri/northgate/duzenle", viewport: TALL, crop: "#design-plan", maxHeight: 640, keep: true },
  {
    name: "panel-colors",
    hash: "#/musteri/hollin/duzenle",
    viewport: TALL,
    act: async (p) => {
      await p.click('.qe-row[data-edit="colors"]');
      await p.waitForSelector(".qe-editor");
    },
    crop: ".qe-editor",
    keep: true,
  },
  {
    name: "panel-services",
    hash: "#/musteri/hollin/duzenle",
    viewport: TALL,
    act: async (p) => {
      await p.click('.qe-row[data-edit="services"]');
      await p.waitForSelector(".qe-editor");
    },
    crop: ".qe-editor",
    keep: true,
  },
  { name: "panel-brand", hash: "#/musteri/hollin/marka", viewport: TALL, crop: ".board", keep: true },
  {
    name: "panel-new",
    hash: "#/yeni",
    viewport: TALL,
    act: async (p) => {
      await p.fill("#nc-name", "Kirkstall Bike Works");
      await p.fill("#nc-industry", "bicycle repair");
    },
    crop: ".nc-panel",
    keep: true,
  },
  { name: "panel-analysis", hash: "#/analiz", viewport: TALL, crop: "#view", maxHeight: 620, keep: true },
  { name: "panel-quote", hash: "#/musteri/hollin/teklif", viewport: TALL, crop: ".proposal", maxHeight: 760, keep: true },
  { name: "panel-settings", hash: "#/ayarlar", viewport: TALL, crop: "#view", maxHeight: 620, keep: true },
  { name: "phone-clients", hash: "#/", viewport: PHONE, keep: false },
  { name: "phone-client", hash: "#/musteri/hollin", viewport: PHONE, keep: false },
];

async function panelShots(browser: Browser, base: string): Promise<void> {
  for (const theme of THEMES)
    for (const s of PANEL_SHOTS) {
      if (!wanted(s.name) && !(s.name.startsWith("phone") && wanted("phones")) && !(s.name === "panel-client" && wanted("hero"))) continue;
      const page = await open(browser, base, s.hash, theme, s.viewport);
      if (s.act) await s.act(page);
      await settle(page);
      const file = s.keep ? path.join(IMAGES, `${s.name}-${theme}.png`) : path.join(SOURCES, "shots", `${s.name}-${theme}.png`);
      if (s.crop) {
        const box = await page.locator(s.crop).first().boundingBox();
        if (!box) throw new Error(`${s.name}: ${s.crop} is not on the page`);
        await page.screenshot({ path: file, clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, s.maxHeight ?? box.height) } });
      } else await page.screenshot({ path: file });
      shots.set(`${s.name}-${theme}`, file);
      console.log(`  ${path.relative(FACTORY_ROOT, file)}`);
      await page.close();
    }
}

function adminDb() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(path.join(PARTS_DIR, "migrations")).sort()) db.exec(readFileSync(path.join(PARTS_DIR, "migrations", f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return { prepare: (sql: string) => stmt(sql), batch: async (l: Array<ReturnType<typeof stmt>>) => Promise.all(l.map((s) => s.all())) };
}

const ADMIN_PASSWORD = "demo-password-2026";

async function adminServer(): Promise<{ base: string; server: Server }> {
  const env = {
    DB: adminDb(),
    ASSETS: { fetch: async () => new Response("page") },
    ADMIN_PASSWORD_HASH: hashAdminPassword(ADMIN_PASSWORD),
    SESSION_SECRET: "s".repeat(40),
    ARKE_ADMIN_LANG: "en",
    ARKE_LOCALE: "en-GB",
    ARKE_PRIVACY_LAW: "UK_GDPR",
  };
  const app = createApp({ adminHtml: readFileSync(path.join(PARTS_DIR, "app", "admin.html"), "utf8"), parts: [catalog, inbox] });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers))
      if (typeof v === "string") headers.set(k, k === "cookie" ? v.replace(/(^|; )arke_admin=/, "$1__Host-arke_admin=") : v);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks);
    const r = (await app.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body }), env, {})) as Response;
    const out: Record<string, string> = {};
    r.headers.forEach((v, k) => {
      out[k] = k === "set-cookie" ? v.replace("__Host-", "").replace("; Secure", "") : v;
    });
    res.writeHead(r.status, out).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

async function adminShots(browser: Browser): Promise<void> {
  if (!wanted("admin") && !wanted("phones")) return;
  const { base, server } = await adminServer();
  for (const [name, viewport, tab, keep] of [
    ["admin-catalog", { width: 1280, height: 820 }, null, true],
    ["phone-admin-catalog", PHONE, null, false],
    ["phone-admin-privacy", PHONE, "privacy", false],
  ] as const) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: SCALE });
    await page.goto(`${base}/admin`);
    await page.waitForSelector("#login:not([hidden])");
    await page.fill("#password", ADMIN_PASSWORD);
    await page.click("#login-form button[type=submit]");
    await page.waitForSelector("#app:not([hidden])");
    if (name === "admin-catalog") {
      for (const cat of ["Bread", "Pastries"]) {
        await page.fill("#cat-name", cat);
        await page.click("#cat-form button[type=submit]");
        await page.waitForTimeout(200);
      }
    }
    if (tab) {
      await page.click(`#tabs button[data-part="${tab}"]`);
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(400);
    const file = keep ? path.join(IMAGES, `${name}.png`) : path.join(SOURCES, "shots", `${name}.png`);
    await page.screenshot({ path: file });
    shots.set(name, file);
    console.log(`  ${path.relative(FACTORY_ROOT, file)}`);
    await page.close();
  }
  server.close();
}

function dataUri(file: string): string {
  return `data:image/png;base64,${readFileSync(file).toString("base64")}`;
}

async function composites(browser: Browser): Promise<void> {
  for (const [name, width, height] of [
    ["hero", 1000, 450],
    ["flow", 1040, 700],
    ["architecture", 1040, 760],
    ["phones", 1040, 580],
  ] as const) {
    if (!wanted(name)) continue;
    const source = path.join(SOURCES, `${name}.html`);
    for (const theme of THEMES) {
      const html = readFileSync(source, "utf8").replace(/\{\{shot:([A-Za-z0-9-]+)\}\}/g, (_, shot: string) => {
        const file = shots.get(shot.replace("THEME", theme)) ?? path.join(SOURCES, "shots", `${shot.replace("THEME", theme)}.png`);
        return dataUri(file);
      });
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
      await page.setContent(html.replace("<html", `<html data-theme="${theme}"`), { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      const file = path.join(IMAGES, `${name}-${theme}.png`);
      await page.screenshot({ path: file });
      console.log(`  ${path.relative(FACTORY_ROOT, file)}`);
      await page.close();
    }
  }
}

async function main(): Promise<void> {
  const executable = findBrowser();
  const browser = await launchBrowser(executable);
  if (!browser) throw new Error("No Chromium found: install one (npx playwright install chromium) or set ARKE_BROWSER.");
  mkdirSync(path.join(SOURCES, "shots"), { recursive: true });
  const factory = { ...tempFactory(), defaultTemplate: "custom" };
  const fp = await startPanel(factory);
  try {
    console.log("demo clients");
    await seed(factory, fp.base);
    console.log("panel");
    await panelShots(browser, fp.base);
    console.log("admin screen");
    await adminShots(browser);
    console.log("drawings");
    await composites(browser);
  } finally {
    fp.panel.close();
    await browser.close();
  }
}

await main();
