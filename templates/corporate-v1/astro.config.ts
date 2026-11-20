import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { clientFiles } from "./src/lib/integration";
import { requireEnv, siteUrl } from "./src/lib/env";

const site = siteUrl();

export default defineConfig({
  output: "static",
  outDir: requireEnv("ARKE_OUT_DIR"),
  ...(site ? { site } : {}),
  trailingSlash: "always",
  build: { format: "directory" },
  compressHTML: true,
  devToolbar: { enabled: false },
  integrations: [clientFiles()],
  vite: { plugins: [tailwindcss()] },
});
