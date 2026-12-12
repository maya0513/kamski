import { defineConfig } from "../../../src/config.ts";

export default defineConfig({
  clientNavigation: true,
  i18n: {
    defaultLocale: "en",
    locales: ["en", "ja"],
    messageFormat: "icu",
    missingContent: "notFound",
  },
  site: "https://example.com",
  title: "mini-i18n",
});
