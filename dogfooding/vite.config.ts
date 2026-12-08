import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: [
        "auth.ts",
        "data.ts",
        "kamski.config.ts",
        "kamski.server.ts",
        "sessions.ts",
        "endpoints/**/*.ts",
        "feeds/**/*.ts",
        "islands/**/*.ts",
        "islands/**/*.tsx",
        "lib/**/*.ts",
        "routes/**/*.ts",
        "routes/**/*.tsx",
        "tools/generate-images.ts",
      ],
      exclude: [".kamski/**", "dist/**", "test/**"],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
