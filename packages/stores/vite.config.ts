import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../vite-shared.ts";

export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      files: [
        "src/session-store.ts",
        "src/rate-limit-store.ts",
        "src/rate-limit-window.ts",
        "src/auth-state-store.ts",
        "src/object-store.ts",
        "src/page-cache-store.ts",
        "src/page-cache-declaration.ts",
        "src/mail-outbox-store.ts",
        "src/mail-outbox-store-deferred.ts",
        "src/password-change-store.ts",
        "src/password-reset-store.ts",
        "src/endpoint-idempotency-store.ts",
        "src/session-entry.ts",
      ],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "unicorn/prefer-code-point": "off",
        "no-await-in-loop": "off",
        "max-params": "off",
        "init-declarations": "off",
      },
    },
    {
      files: ["src/mail-outbox-store.test.ts", "src/account-stores.test.ts"],
      rules: {
        "no-throw-literal": "off",
        "typescript/only-throw-error": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      files: [
        "src/session-store-d1.ts",
        "src/rate-limit-store-d1.ts",
        "src/job-dedupe-store-d1.ts",
        "src/job-dedupe-store-sqlite.ts",
        "src/endpoint-idempotency-store-d1.ts",
        "src/endpoint-idempotency-store-sqlite.ts",
        "src/page-cache-store-d1.ts",
        "src/page-cache-store-kv.ts",
        "src/page-cache-store-kv-prune.ts",
        "src/auth-state-store-kv.ts",
        "src/session-store-sqlite.ts",
        "src/rate-limit-store-sqlite.ts",
        "src/page-cache-store-sqlite.ts",
        "src/object-store-r2.ts",
        "src/account-sql.ts",
        "src/password-change-sql.ts",
        "src/password-reset-sql.ts",
        "src/account-stores-d1.ts",
        "src/account-stores-sqlite.ts",
      ],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
        "max-params": "off",
        "init-declarations": "off",
      },
    },
    {
      files: [
        "src/d1-compat.test-helpers.ts",
        "src/d1.test.ts",
        "src/page-cache-kv-prune.test.ts",
        "src/page-cache-store.bench.ts",
      ],
      rules: {
        "typescript/no-base-to-string": "off",
        "typescript/no-unnecessary-type-assertion": "off",
        "typescript/unbound-method": "off",
        "typescript/consistent-return": "off",
      },
    },
    {
      files: ["src/store-encryption.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "no-await-in-loop": "off",
        "typescript/no-non-null-assertion": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
    {
      files: ["src/object-store-file.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/promise-function-async": "off",
        "no-await-in-loop": "off",
        "init-declarations": "off",
      },
    },
  ]),
  pack: sharedPack([
    "src/index.ts",
    "src/internal.ts",
    "src/d1.ts",
    "src/kv.ts",
    "src/sqlite.ts",
    "src/r2.ts",
    "src/node.ts",
  ]),
  run: {
    tasks: {
      bench: {
        command: "node src/session-store.bench.ts && node src/page-cache-store.bench.ts",
      },
    },
  },
  test: {
    coverage: sharedCoverage(
      ["src/**/*.ts"],
      [
        "src/index.ts",
        "src/internal.ts",
        "src/d1.ts",
        "src/kv.ts",
        "src/sqlite.ts",
        "src/r2.ts",
        "src/node.ts",
        "src/ts-reset.d.ts",
      ],
    ),
  },
});
