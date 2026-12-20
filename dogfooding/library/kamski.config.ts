import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  swapNavigation: true,
  trustedClientIpHeader: "cf-connecting-ip",
  cloudflare: {
    d1Bindings: ["DB"],
    kvBindings: ["PAGE_CACHE"],
    queueBindings: ["JOBS"],
  },
  csp: {
    directives: {
      "frame-ancestors": ["'none'"],
    },
  },
  lang: "en",
  openapi: { title: "Maple Street Library API", version: "0.1.0" },
  site: "https://maple-street-library.example",
  title: "Maple Street Library",
});
