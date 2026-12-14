import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Field Notes",
  site: "https://field-notes.example",
  clientNavigation: true,
  lang: "en",
  i18n: {
    locales: ["en", "ja"],
    messageFormat: "icu",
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
});
