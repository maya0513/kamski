import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**"],
  },
  lint: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**"],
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
        files: ["src/cli/cli.ts"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["src/dev/dev.ts"],
        rules: {
          "no-console": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/server/server.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/build/build-helpers.ts"],
        rules: {
          "no-await-in-loop": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/server/cloudflare.ts"],
        rules: {
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/server/bun.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/build/image-codecs.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/build/image-generation.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/dev/dev-http.ts"],
        rules: {
          "no-console": "off",
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/serializer.ts"],
        rules: {
          "unicorn/no-useless-undefined": "off",
        },
      },
      {
        files: ["src/client/client.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "no-console": "off",
        },
      },
      {
        files: ["src/client/api-client.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "max-classes-per-file": "off",
        },
      },
      {
        files: ["src/client/form.ts"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["test/api-client.test.ts"],
        rules: {
          "typescript/no-generated-empty-object-type": "off",
        },
      },
      {
        files: ["src/build/build.ts"],
        rules: {
          "no-template-curly-in-string": "off",
          "no-await-in-loop": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/routing/manifest.ts"],
        rules: {
          "new-cap": [
            "error",
            {
              capIsNewExceptions: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
            },
          ],
        },
      },
      {
        files: ["src/build/server-entry.ts", "src/build/entry-sources.ts"],
        rules: {
          "no-template-curly-in-string": "off",
        },
      },
      {
        files: ["test/**", "bench/**"],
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
        },
      },
    ],
  },
  pack: {
    entry: [
      "src/index.ts",
      "src/internal.ts",
      "src/client/client.ts",
      "src/vite.ts",
      "src/build/build.ts",
      "src/dev/dev.ts",
      "src/server/server.ts",
      "src/server/cloudflare.ts",
      "src/server/bun.ts",
      "src/cli/cli.ts",
      "src/cli/cli-entry.ts",
    ],
    dts: true,
    format: "esm",
    fixedExtension: false,
  },
  run: {
    tasks: {
      build: { command: "vp pack" },
      check: { command: "vp check" },
      test: { command: "vp test --coverage" },
      bench: {
        command:
          "node bench/router.bench.ts && node bench/serializer.bench.ts && node bench/render.bench.ts && node bench/runtime.bench.ts",
      },
    },
  },
  test: {
    projects: [
      {
        test: {
          name: "node",
          include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
          exclude: [
            "test/client-navigation.test.ts",
            "test/client.test.tsx",
            "test/form.test.ts",
            "test/stream-swap.test.tsx",
            "test/stream.test.tsx",
          ],
        },
      },
      {
        test: {
          name: "dom",
          include: [
            "test/client-navigation.test.ts",
            "test/client.test.tsx",
            "test/form.test.ts",
            "test/stream-swap.test.tsx",
            "test/stream.test.tsx",
          ],
          environment: "happy-dom",
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts", "src/**/*.tsx"],
      exclude: [
        "src/index.ts",
        "src/internal.ts",
        "src/ts-reset.d.ts",
        "src/cli/cli-entry.ts",
        "src/routing/middleware.ts",
      ],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
