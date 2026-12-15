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
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-member-access": "off",
          "typescript/no-unsafe-return": "off",
          "no-empty-function": "off",
          "typescript/explicit-function-return-type": "off",
          "init-declarations": "off",
          "require-await": "off",
          "typescript/require-await": "off",
          "typescript/no-invalid-void-type": "off",
        },
      },
    ]),
    ignorePatterns: ["dist/**", "coverage/**"],
  },
});
