import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  title: "Saurus Institute",
  lang: "en",
  site: "https://saurus.example",
  clientNavigation: true,
  openapi: { title: "Saurus Institute API", version: "0.1.0" },
  cloudflare: { kvBindings: ["SESSIONS", "PAGE_CACHE"] },
});
