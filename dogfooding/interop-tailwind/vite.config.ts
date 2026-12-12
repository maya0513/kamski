import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["*.ts", "endpoints/**/*.ts", "islands/**/*.tsx", "routes/**/*.tsx"],
      exclude: [".kamski/**", "dist/**", "test/**", "vite.config.ts"],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
