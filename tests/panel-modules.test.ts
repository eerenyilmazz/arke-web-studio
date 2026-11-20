import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FACTORY_ROOT } from "../src/config.js";

const MISSING_NAME = new Set([2304, 2581, 2582, 2305, 2552, 2724, 2448, 2307]);

describe("panel browser modules", () => {
  it("every name used in the panel scripts is declared or imported", () => {
    const tsc = path.join(FACTORY_ROOT, "node_modules", ".bin", "tsc");
    const run = spawnSync(
      tsc,
      [
        "--ignoreConfig",
        "--allowJs",
        "--checkJs",
        "--noEmit",
        "--skipLibCheck",
        "--listFiles",
        "--target",
        "es2022",
        "--module",
        "esnext",
        "--moduleResolution",
        "bundler",
        "--lib",
        "es2022,dom,dom.iterable",
        path.join(FACTORY_ROOT, "panel", "app.js"),
      ],
      { encoding: "utf8", timeout: 120_000 },
    );
    const out = `${run.stdout}${run.stderr}`;
    const problems = out.split("\n").filter((line) => {
      const m = /error TS(\d+):/.exec(line);
      return m && MISSING_NAME.has(Number(m[1]));
    });
    expect(problems).toEqual([]);
    expect(out.split("\n").filter((l) => l.includes("/panel/js/")).length).toBeGreaterThan(5);
  });
});
