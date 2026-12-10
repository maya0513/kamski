import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  title: "Product Catalog",
  lang: "en",
  site: "https://catalog.example",
  clientNavigation: true,
  openapi: { title: "Product Catalog API", version: "0.1.0" },
});
