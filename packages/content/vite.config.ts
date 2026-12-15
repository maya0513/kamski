import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      files: ["src/declare.ts", "src/access.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
  ]),
  pack: sharedPack(["src/index.ts", "src/internal.ts"]),
  test: {
    coverage: sharedCoverage(
      ["src/**/*.ts"],
      ["src/index.ts", "src/internal.ts", "src/ts-reset.d.ts"],
    ),
  },
});
