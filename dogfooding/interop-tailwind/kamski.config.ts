import { defineConfig, definePlugin } from "@kamski-js/frontend";

export default defineConfig({
  plugins: [
    definePlugin({
      name: "tailwind",
      prepare: { export: "tailwindPrepare", module: "./lib/prepare.ts" },
    }),
  ],
  requiredAssets: ["style.css"],
  lang: "en",
  title: "Reading List",
});
