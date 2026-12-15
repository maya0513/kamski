import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      files: ["src/session.ts", "src/session-cookies.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
    {
      files: ["src/session-cookies.ts"],
      rules: {
        "typescript/promise-function-async": "off",
      },
    },
    {
      files: [
        "src/cbor.ts",
        "src/passkey.ts",
        "src/passkey-endpoints.ts",
        "src/oauth-endpoints.ts",
        "src/auth-state.ts",
        "test/oauth-passkey.test.ts",
        "test/passkey-helpers.ts",
        "test/oauth.test.ts",
        "test/passkey-invalid.test.ts",
      ],
      rules: {
        "no-bitwise": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "unicorn/max-nested-calls": "off",
        "typescript/promise-function-async": "off",
        "require-await": "off",
        "typescript/require-await": "off",
        "max-params": "off",
        "unicorn/number-literal-case": "off",
      },
    },
  ]),
  pack: sharedPack(["src/index.ts"]),
  run: {
    tasks: {
      bench: {
        command: "node bench/session.bench.ts",
      },
    },
  },
  test: {
    coverage: sharedCoverage(["src/**/*.ts"], ["src/index.ts", "src/ts-reset.d.ts"]),
  },
});
