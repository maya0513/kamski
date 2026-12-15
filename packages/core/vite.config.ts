import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は config/vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      // 実行時検査が型の根拠であり、表明は推論の接続点に限る。
      // 検証ライブラリ v は値と型名前空間を同名で持つため宣言マージが要る。
      files: ["src/validation/composite.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "no-redeclare": "off",
        "typescript/no-namespace": "off",
      },
    },
    {
      // Node の http が必ず設定する値の表明と、順序が契約の逐次書き込みのための解禁。
      files: ["src/server/node.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
        "no-void": "off",
        "require-await": "off",
        "typescript/require-await": "off",
      },
    },
    {
      // Health checks are declared against the app ctx type and run with the ctx the framework owns, so the unchecked call is confined to this boundary.
      files: ["src/lifecycle.ts", "src/env-declaration.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/promise-function-async": "off",
      },
    },
    {
      // The memory object store is a synchronous implementation of the async store contract, and the file store walks directories sequentially.
      files: ["src/storage.ts", "src/storage-node.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/promise-function-async": "off",
        "no-await-in-loop": "off",
        "init-declarations": "off",
      },
    },
    {
      // Queue processing is fire-and-forget by contract, the runner reports failures to the process log when no handler is declared, and the job run signature carries ctx, name, payload, and metadata.
      files: ["src/jobs.ts", "src/jobs-node.ts", "src/cron.ts"],
      rules: {
        "no-void": "off",
        "no-console": "off",
        "max-params": "off",
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/promise-function-async": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // 長さを確認済みのセグメントへの添字アクセスが境界に要る。
      files: ["src/routing/match.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
  ]),
  // 配布する入口の一覧。package.json のサブパス export に対応する。
  pack: sharedPack(["src/index.ts", "src/internal.ts", "src/node.ts", "src/sqlite.ts"]),
  run: {
    tasks: {
      build: { command: "vp pack" },
      check: { command: "vp check" },
      test: { command: "vp test --coverage" },
      bench: {
        command: "node bench/validator.bench.ts",
      },
    },
  },
  test: {
    // バレルと型のみのファイルは実行時コードを持たないため除外する。
    coverage: sharedCoverage(
      ["src/**/*.ts"],
      [
        "src/index.ts",
        "src/internal.ts",
        "src/node.ts",
        "src/sqlite.ts",
        "src/ts-reset.d.ts",
        "src/body-field-shape.ts",
        "src/d1.ts",
        "src/openapi-options.ts",
      ],
    ),
  },
});
