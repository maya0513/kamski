import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  clientNavigation: true,
  cloudflare: { d1Bindings: ["DB"] },
  lang: "en",
  openapi: { title: "Admin Console API", version: "0.1.0" },
  site: "https://admin-console.example",
  title: "Admin Console",
});
