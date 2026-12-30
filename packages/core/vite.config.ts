import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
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
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/promise-function-async": "off",
      },
    },
    {
      // The memory object store is a synchronous implementation of the async store contract, and the file store walks directories sequentially.
      files: ["src/storage.ts"],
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
      files: [
        "src/jobs.ts",
        "src/jobs-node.ts",
        "src/jobs-cloudflare.ts",
        "src/jobs-memory.ts",
        "src/job-claim.ts",
        "src/job-dedupe.ts",
        "src/job-payload.ts",
        "src/job-queue.ts",
        "src/job-occurrence.ts",
        "src/job-runtime.ts",
        "src/jobs-harness.ts",
        "src/jobs-resolve.ts",
        "src/jobs-consumer.ts",
        "src/jobs-memory-state.ts",
        "src/jobs-memory-enqueue.ts",
        "src/job-schedule.ts",
        "src/job-transport.ts",
        "src/cron.ts",
        "src/endpoint-idempotency-store.ts",
      ],
      rules: {
        "no-void": "off",
        "no-empty-function": "off",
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
      // The request scope owns fire-and-forget after tasks, reports unobserved
      // Failures to the process log, and layers fields over an arbitrary ctx.
      files: [
        "src/request-scope.ts",
        "src/observability.ts",
        "src/trace-scope.ts",
        "src/traceparent.ts",
        "src/after-drain.ts",
        "src/define-observability.ts",
      ],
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
      // Parsed address groups are length-checked before indexed access.
      files: ["src/client-ip.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // WebSocket frame headers and masking are bit fields, and the frame reader checks each length before it indexes.
      files: ["src/server/websocket-frame.ts"],
      rules: {
        "no-bitwise": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // 長さを確認済みのセグメントへの添字アクセスが境界に要る。
      files: ["src/routing/match.ts", "src/order-log.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
  ]),
  // 配布する入口の一覧。package.json のサブパス export に対応する。
  pack: sharedPack(["src/index.ts", "src/internal.ts", "src/node.ts"]),
  run: {
    tasks: {
      build: { command: "vp pack" },
      check: { command: "vp check" },
      test: { command: "vp test --coverage" },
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
        "src/ts-reset.d.ts",
        "src/body-field-shape.ts",
        "src/d1.ts",
        "src/openapi-options.ts",
      ],
    ),
  },
});
