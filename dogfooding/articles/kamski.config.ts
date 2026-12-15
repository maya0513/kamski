import { defineConfig, definePlugin } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  images: { formats: ["avif", "webp"] },
  title: "Field Notes",
  site: "https://field-notes.example",
  swapNavigation: true,
  pwa: {
    backgroundColor: "#ffffff",
    description: "Notes from the field, readable offline.",
    icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
    name: "Field Notes",
    offline: "/offline",
    shortName: "Notes",
    themeColor: "#111111",
  },
  lang: "en",
  i18n: {
    locales: ["en", "ja"],
    messageFormat: "icu",
    missingContent: "notFound",
    missingTranslation: "error",
    prefixDefaultLocale: false,
  },
  plugins: [
    definePlugin({
      build: {
        module: "./lib/site-ops-build.ts",
        options: { disallow: ["/search", "/ja/search"] },
      },
      name: "site-ops",
      server: {
        module: "./lib/site-ops-server.ts",
        options: { noindexPaths: ["/search", "/ja/search"] },
      },
    }),
  ],
  csp: {
    directives: {
      "frame-ancestors": ["'none'"],
      "img-src": ["'self'", "data:"],
    },
  },
});
