import { defineConfig, definePlugin } from "@kamski-js/frontend";

export default defineConfig({
  csp: {
    directives: {
      "style-src": ["'self'"],
    },
  },
  lang: "en",
  plugins: [
    definePlugin({
      name: "panda",
      prepare: { export: "pandaPrepare", module: "./lib/prepare.ts" },
    }),
    definePlugin({
      name: "vanilla-extract",
      vite: { export: "vanillaExtract", module: "./lib/vite-plugins.ts" },
    }),
    definePlugin({
      name: "stylex",
      vite: { export: "stylexPlugin", module: "./lib/vite-plugins.ts" },
    }),
  ],
  requiredAssets: ["panda.css"],
  title: "Style Gallery",
});
