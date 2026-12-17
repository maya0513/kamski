import { defineConfig } from "vite-plus";
import { sharedLint } from "../config/vite-shared.ts";

export default defineConfig({
  fmt: {
    ignorePatterns: ["dist/**", "coverage/**"],
  },
  lint: {
    ...sharedLint([
      {
        files: ["**/*.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "typescript/no-non-null-assertion": "off",
        },
      },
    ]),
    ignorePatterns: ["dist/**", "coverage/**"],
  },
});
