import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  swapNavigation: true,
  trustedClientIpHeader: "cf-connecting-ip",
  cloudflare: { crons: ["0 * * * *"], d1Bindings: ["DB"], queueBindings: ["JOBS"] },
  lang: "en",
  openapi: { title: "Admin Console API", version: "0.1.0" },
  site: "https://admin-console.example",
  siteOverrideEnv: "ORIGIN",
  title: "Admin Console",
});
