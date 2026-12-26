import { defineConfig } from "vite-plus";
import { stylexPlugin, vanillaExtract } from "./lib/vite-plugins.ts";

export default defineConfig({
  plugins: [vanillaExtract(), stylexPlugin()],
  test: {
    coverage: {
      provider: "v8",
      include: [
        "*.ts",
        "endpoints/**/*.ts",
        "islands/**/*.tsx",
        "lib/**/*.ts",
        "routes/**/*.tsx",
        "server/**/*.ts",
      ],
      exclude: [
        "**/*.workers.ts",
        ".kamski/**",
        "dist/**",
        "test/**",
        "vite.config.ts",
        "panda.config.ts",
      ],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
