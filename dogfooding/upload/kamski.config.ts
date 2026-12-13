import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Photo Desk",
  lang: "en",
  site: "https://photodesk.example",
  clientNavigation: true,
  cloudflare: { d1Bindings: ["DB"] },
  csp: false,
  images: { quality: 80, widths: [320, 640, 960] },
  maxBodyBytes: 10_000_000,
});
