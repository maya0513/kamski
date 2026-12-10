import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  title: "Corner Shop",
  lang: "en",
  site: "https://corner-shop.example",
  clientNavigation: true,
  openapi: { title: "Corner Shop API", version: "0.1.0" },
  cloudflare: { kvBindings: ["SESSIONS", "PAGE_CACHE"] },
});
