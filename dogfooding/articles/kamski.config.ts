import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  title: "Field Notes",
  site: "https://field-notes.example",
  clientNavigation: true,
  i18n: {
    defaultLocale: "en",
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
