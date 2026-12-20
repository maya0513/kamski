import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: [
        "*.ts",
        "endpoints/**/*.ts",
        "feeds/**/*.ts",
        "islands/**/*.ts",
        "islands/**/*.tsx",
        "components/**/*.ts",
        "components/**/*.tsx",
        "lib/**/*.ts",
        "routes/**/*.ts",
        "routes/**/*.tsx",
        "server/**/*.ts",
      ],
      exclude: ["**/*.workers.ts", ".kamski/**", "dist/**", "test/**", "vite.config.ts"],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
