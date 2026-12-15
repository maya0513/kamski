import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      files: ["src/codecs.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
  ]),
  pack: sharedPack(["src/index.ts"]),
  test: {
    coverage: sharedCoverage(["src/**/*.ts"], ["src/ts-reset.d.ts", "src/types.ts"]),
  },
});
