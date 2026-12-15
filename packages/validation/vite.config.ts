import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      files: ["src/composite.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-redeclare": "off",
        "typescript/no-namespace": "off",
      },
    },
  ]),
  pack: sharedPack(["src/index.ts", "src/internal.ts"]),
  run: {
    tasks: {
      bench: {
        command: "node bench/validator.bench.ts",
      },
    },
  },
  test: {
    coverage: sharedCoverage(
      ["src/**/*.ts"],
      ["src/index.ts", "src/internal.ts", "src/ts-reset.d.ts", "src/description.ts"],
    ),
  },
});
