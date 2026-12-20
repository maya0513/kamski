import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Corner Shop",
  lang: "en",
  site: "https://corner-shop.example",
  swapNavigation: true,
  trustedClientIpHeader: "cf-connecting-ip",
  openapi: { title: "Corner Shop API", version: "0.1.0" },
  cloudflare: {
    crons: ["* * * * *"],
    d1Bindings: ["DB"],
    kvBindings: ["PAGE_CACHE"],
    queueBindings: ["JOBS"],
  },
});
