import { defineConfig, definePlugin } from "@kamski-js/frontend";

export default defineConfig({
  requiredAssets: ["style.css"],
  images: {
    formats: ["avif", "webp"],
    remote: {
      "cover.png": "https://upload.wikimedia.org/wikipedia/commons/3/3b/Vista%2C_CA_Landscape.png",
    },
  },
  ogImage: {
    fonts: [
      "./node_modules/@expo-google-fonts/zen-kaku-gothic-new/400Regular/ZenKakuGothicNew_400Regular.ttf",
      "./node_modules/@expo-google-fonts/zen-kaku-gothic-new/700Bold/ZenKakuGothicNew_700Bold.ttf",
    ],
  },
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
