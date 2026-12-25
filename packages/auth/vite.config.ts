import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../vite-shared.ts";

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
      files: [
        "src/password-reset-request-endpoints.test.ts",
        "src/password-reset-confirm-endpoints.test.ts",
      ],
      rules: {
        "no-await-in-loop": "off",
        "typescript/non-nullable-type-assertion-style": "off",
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
        "src/password-hasher.ts",
        "src/oauth-passkey.test.ts",
        "src/passkey.test-helpers.ts",
        "src/oauth.test.ts",
        "src/passkey-invalid.test.ts",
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
        command: "node src/session.bench.ts",
      },
    },
  },
  test: {
    coverage: sharedCoverage(["src/**/*.ts"], ["src/index.ts", "src/ts-reset.d.ts"]),
  },
});
