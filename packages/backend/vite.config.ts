import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**", "examples/basic/.generated/**"],
  },
  lint: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**", "examples/basic/.generated/**"],
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
    categories: {
      correctness: "error",
      suspicious: "error",
      pedantic: "error",
      perf: "error",
      style: "error",
      restriction: "error",
      nursery: "error",
    },
    rules: {
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "typescript/await-thenable": "error",
      "typescript/method-signature-style": ["error", "method"],
      "no-undef": "off",
      "no-undefined": "off",
      "id-length": "off",
      "no-magic-numbers": "off",
      "no-async-await": "off",
      "no-optional-chaining": "off",
      "no-rest-spread-properties": "off",
      "prefer-readonly-parameter-types": "off",
      "func-style": "off",
      "no-use-before-define": "off",
      "sort-imports": "off",
      "sort-vars": "off",
      "sort-keys": "off",
      "one-var": "off",
      "no-ternary": "off",
      "no-null": "off",
      "import-style": "off",
      "max-statements": ["error", { max: 50 }],
      "max-lines-per-function": ["error", { max: 150 }],
      complexity: ["error", { max: 20 }],
      "max-lines": ["error", { max: 400 }],
    },
    overrides: [
      {
        files: ["src/endpoints/endpoint.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/build/openapi.ts"],
        rules: {
          "default-case": "off",
          "typescript/consistent-return": "off",
        },
      },
      {
        files: ["test/openapi.test.ts"],
        rules: {
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["src/validation/composite.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "no-redeclare": "off",
          "typescript/no-namespace": "off",
        },
      },
      {
        files: ["src/memory-ctx.ts"],
        rules: {
          "require-await": "off",
          "typescript/require-await": "off",
        },
      },
      {
        files: ["src/session.ts"],
        rules: {
          "require-await": "off",
          "typescript/require-await": "off",
        },
      },
      {
        files: ["src/build/discovery.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/routing/route-table.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["src/server/node.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["test/node.test.ts"],
        rules: {
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["src/endpoints/dispatch.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/routing/match.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["test/endpoint.test.ts"],
        rules: {
          "typescript/no-generated-empty-object-type": "off",
        },
      },
      {
        files: ["examples/basic/main.ts"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["test/**", "examples/**"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-member-access": "off",
          "typescript/no-unsafe-return": "off",
          "no-empty-function": "off",
          "class-methods-use-this": "off",
          "typescript/explicit-member-accessibility": "off",
          "typescript/explicit-function-return-type": "off",
          "typescript/strict-void-return": "off",
          "typescript/dot-notation": "off",
          "no-await-expression-member": "off",
          "prefer-import-meta-properties": "off",
          "init-declarations": "off",
          "no-proto": "off",
          "prefer-object-has-own": "off",
          "no-useless-undefined": "off",
          "require-await": "off",
          "typescript/require-await": "off",
        },
      },
    ],
  },
  pack: {
    entry: [
      "src/index.ts",
      "src/build/discovery.ts",
      "src/server/node.ts",
      "src/routing/route-table.ts",
    ],
    dts: true,
    format: "esm",
    fixedExtension: false,
  },
  run: {
    tasks: {
      bench: {
        command:
          "node bench/body.bench.ts && node bench/dispatch.bench.ts && node bench/hooks.bench.ts && node bench/openapi.bench.ts && node bench/session.bench.ts && node bench/sse.bench.ts && node bench/validator.bench.ts",
      },
    },
  },
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts", "src/ts-reset.d.ts"],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
