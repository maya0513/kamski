import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Community Halls",
  lang: "en",
  site: "https://halls.example",
  clientNavigation: true,
  i18n: {
    locales: ["en", "ja"],
    missingContent: "notFound",
    missingTranslation: "error",
    prefixDefaultLocale: false,
  },
  csp: {
    directives: {
      "frame-ancestors": ["'none'"],
      "img-src": ["'self'", "data:"],
    },
  },
  openapi: { title: "Community Halls API", version: "0.1.0" },
});
