import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Product Catalog",
  lang: "en",
  site: "https://catalog.example",
  clientNavigation: true,
  csp: {
    directives: {
      "block-all-mixed-content": true,
      "img-src": ["'self'", "data:", "blob:"],
      "worker-src": ["'none'"],
    },
  },
  openapi: { title: "Product Catalog API", version: "0.1.0" },
});
