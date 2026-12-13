import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Corner Shop",
  lang: "en",
  site: "https://corner-shop.example",
  clientNavigation: true,
  openapi: { title: "Corner Shop API", version: "0.1.0" },
  cloudflare: { d1Bindings: ["DB"], kvBindings: ["PAGE_CACHE"] },
});
