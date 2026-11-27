import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeProductRecord } from "../../src/deploy/app.js";
import { localPreviewDir, saveClientSecret } from "../../src/lib/core/accounts.js";
import type { RunOptions } from "../../src/lib/core/exec.js";
import { clientPaths } from "../../src/lib/core/paths.js";
import { AppPreview } from "../../src/panel/app-preview.js";
import { prepareAppParts } from "../../src/panel/app-parts.js";
import * as tools from "../../src/tools.js";
import { COMPLETE_CONTENT, COMPLETE_PATCH, installStubTemplate, tempFactory } from "../helpers.js";

const keep = process.env.ARKE_ACCOUNTS_DIR;
beforeEach(() => {
  process.env.ARKE_ACCOUNTS_DIR = mkdtempSync(path.join(os.tmpdir(), "arke-app-preview-"));
});
afterEach(() => {
  process.env.ARKE_ACCOUNTS_DIR = keep;
});

async function shopClient(slug = "yerel-dukkan", product: "ecommerce" | "showcase" = "ecommerce") {
  const f = tempFactory();
  installStubTemplate(f.templatesDir);
  await tools.createClient(f, { slug, businessName: "Yerel Dükkan", industry: "shop", hostingModel: "managed", country: "TR" });
  tools.updateClientConfig(f, { slug, patch: COMPLETE_PATCH });
  const locale = (JSON.parse(readFileSync(clientPaths(f.clientsRoot, slug).config, "utf8")) as { i18n: { defaultLocale: string } }).i18n.defaultLocale;
  tools.saveContent(f, { slug, locale, content: COMPLETE_CONTENT });
  const paths = clientPaths(f.clientsRoot, slug);
  writeProductRecord(paths, { product });
  prepareAppParts(paths, slug);
  expect((await tools.buildSite(f, { slug })).passed).toBe(true);
  return { f, paths, slug };
}

function fakes(ready = true) {
  const runs: string[][] = [];
  const spawns: string[][] = [];
  let kills = 0;
  const wranglerJs = path.join(mkdtempSync(path.join(os.tmpdir(), "arke-wr-")), "wrangler.js");
  writeFileSync(wranglerJs, "");
  return {
    runs,
    spawns,
    kills: () => kills,
    opts: {
      port: 47999,
      wranglerJs,
      readyTimeoutMs: 200,
      run: async (_c: string, args: readonly string[], _o: RunOptions) => {
        runs.push(args.slice(1));
        return { code: 0, stdout: "", stderr: "" };
      },
      spawn: (_c: string, args: readonly string[]) => {
        spawns.push(args.slice(1));
        return { kill: () => (kills++, true), on: () => undefined } as never;
      },
      ready: async () => ready,
    },
  };
}

describe("the shop's backend in the panel's local preview", () => {
  it("runs the client's own Worker with a local database and test payments, keeping secrets out of the client folder", async () => {
    const { f, paths, slug } = await shopClient();
    saveClientSecret(slug, "ADMIN_PASSWORD_HASH", "hash-value-not-in-the-client-folder");
    const fk = fakes();
    const preview = new AppPreview(fk.opts);
    expect(preview.isApp(f, slug)).toBe(true);
    expect(await preview.show(f, slug)).toEqual({ app: true, url: "http://127.0.0.1:47999/", adminPassword: true });

    const dir = localPreviewDir(slug);
    expect(dir.startsWith(paths.root)).toBe(false);
    const config = JSON.parse(readFileSync(path.join(dir, "wrangler.json"), "utf8")) as Record<string, unknown> & {
      vars: Record<string, string>;
      d1_databases: Array<{ migrations_dir: string; database_name: string }>;
      assets: { directory: string };
    };
    expect(config.main).toBe(path.join(paths.root, "app", "worker.js"));
    expect(config.d1_databases[0]).toMatchObject({ database_name: "local-preview", migrations_dir: path.join(paths.root, "app", "migrations") });
    expect(config.vars).toMatchObject({ ARKE_PAYMENT_PROVIDER: "test", ARKE_PAYMENT_TEST: "on", ARKE_PRIVACY_LAW: "KVKK" });
    expect(JSON.parse(config.vars.ARKE_SELLER!)).toMatchObject({ country: "TR" });
    expect(existsSync(path.join(config.assets.directory, "index.html"))).toBe(true);
    expect(config.assets.directory.startsWith(dir)).toBe(true);
    expect(JSON.stringify(config)).not.toContain("hash-value");
    expect(readFileSync(path.join(dir, ".dev.vars"), "utf8")).toContain('ADMIN_PASSWORD_HASH="hash-value-not-in-the-client-folder"');

    expect(fk.runs).toEqual([
      ["d1", "migrations", "apply", "local-preview", "--local", "--config", path.join(dir, "wrangler.json"), "--persist-to", path.join(dir, "state")],
    ]);
    expect(fk.spawns[0]!.slice(0, 1)).toEqual(["dev"]);
    expect(fk.spawns[0]).toEqual(expect.arrayContaining(["--port", "47999", "--ip", "127.0.0.1", "--persist-to", path.join(dir, "state")]));

    expect((await preview.show(f, slug)).app).toBe(true);
    expect(fk.spawns).toHaveLength(1);
    writeFileSync(path.join(paths.distDir, "extra.html"), "<p>new</p>");
    await preview.show(f, slug);
    expect(fk.spawns).toHaveLength(2);
    expect(fk.kills()).toBe(1);
    preview.stop();
    expect(fk.kills()).toBe(2);
  });

  it("says why when the backend cannot start, and leaves showcase sites to the plain preview", async () => {
    const { f, slug } = await shopClient();
    const slow = fakes(false);
    expect(await new AppPreview(slow.opts).show(f, slug)).toEqual({ app: false, reason: "Mağaza parçaları bu bilgisayarda başlatılamadı." });
    expect(slow.kills()).toBe(1);

    const broken = fakes();
    const failing = new AppPreview({ ...broken.opts, run: async () => ({ code: 1, stdout: "", stderr: "boom" }) });
    expect(await failing.show(f, slug)).toEqual({ app: false, reason: "Mağazanın deneme veritabanı bu bilgisayarda kurulamadı." });
    expect(broken.spawns).toEqual([]);

    expect(await new AppPreview({ ...broken.opts, wranglerJs: "/nope/wrangler.js" }).show(f, slug)).toMatchObject({ app: false });

    const site = await shopClient("vitrin-co", "showcase");
    expect(new AppPreview(broken.opts).isApp(site.f, site.slug)).toBe(false);
  });
});
