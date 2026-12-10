import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  clientNavigation: true,
  cloudflare: { kvBindings: ["SESSIONS", "PAGE_CACHE"] },
  lang: "en",
  openapi: { title: "Admin Console API", version: "0.1.0" },
  site: "https://admin-console.example",
  title: "Admin Console",
});
