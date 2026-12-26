import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Photo Desk",
  lang: "en",
  site: "https://photodesk.example",
  swapNavigation: true,
  trustedClientIpHeader: "cf-connecting-ip",
  cloudflare: { d1Bindings: ["DB"], r2Bindings: ["PHOTOS"] },
  csp: false,
  images: { quality: 80, transformer: "./lib/image-transformer.ts", widths: [320, 640, 960] },
  maxBodyBytes: 10_000_000,
});
