import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  title: "Photo Desk",
  lang: "en",
  site: "https://photodesk.example",
  clientNavigation: true,
  cloudflare: { kvBindings: ["SESSIONS"] },
});
