import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import { unplugin } from "@stylexjs/unplugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [vanillaExtractPlugin(), unplugin.vite({ useCSSLayers: true })],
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
