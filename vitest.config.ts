import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    env: { ARKE_SCREENSHOTS: "off", ARKE_SELF_HOST_FONTS: "off", ARKE_ACCOUNTS_DIR: path.join(os.tmpdir(), `arke-accounts-test-${process.pid}`) },
    testTimeout: 20_000,
  },
});
