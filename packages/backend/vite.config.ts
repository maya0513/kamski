import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      // The kamski-routes command reports to the console, and its argv length is checked before the pair is read.
      files: ["src/build/routes-cli.ts"],
      rules: {
        "no-console": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // Name-keyed records start without a prototype so declared names stay own keys.
      files: [
        "src/build/openapi-access.ts",
        "src/build/openapi-schema.ts",
        "src/build/openapi.ts",
        "src/endpoints/declaration-checks-headers.ts",
        "src/endpoints/dispatch-shared.ts",
      ],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 無効イベントを飛ばしながら次のイベントを引くため、pull 内の逐次 await が仕組みそのもの。
      files: ["src/sse.ts"],
      rules: {
        "init-declarations": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // 検証を通した input の組み立てが契約であり、型の表明はこの境界に限る。
      // JSON 応答の組み立ては全応答の経路であり、手組みの方が速いことを計測済み。
      files: [
        "src/endpoints/cache-invalidation.ts",
        "src/endpoints/define-endpoint.ts",
        "src/endpoints/endpoint.ts",
        "src/endpoints/endpoint-declaration.ts",
        "src/endpoints/endpoint-impl.ts",
        "src/endpoints/endpoint-options.ts",
      ],
      rules: {
        "max-params": "off",
        "typescript/no-invalid-void-type": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/no-generated-empty-object-type": "off",
        "unicorn/prefer-response-static-json": "off",
      },
    },
    {
      // 上限で打ち切る body の読み取りは逐次 read が仕組みそのもの。
      files: ["src/endpoints/body.ts"],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 依存解決済みの値を宣言順のタプルとして組み立てるのが契約であり、型の表明はこの境界に限る。
      files: ["src/endpoints/requirements.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 閉じた union の switch は全分岐を尽くすため、到達しない default は置かない。
      files: ["src/build/openapi.ts"],
      rules: {
        "default-case": "off",
        "typescript/consistent-return": "off",
      },
    },
    {
      // 確認済みの値を取り出す形にする（! は全体で禁止のため as を使う）。
      files: ["src/openapi.test.ts", "src/openapi-sse.test.ts"],
      rules: {
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      files: ["src/endpoints/rate-limit.ts", "src/endpoints/idempotency.ts"],
      rules: {
        "no-await-in-loop": "off",
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 発見は順序の決定性と失敗箇所の特定のため逐次 import する。宣言の形は契約で固定される。
      files: ["src/build/discovery.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // 表と宣言の対応は同じ発見結果から組み立てるため、形は保証済み。
      files: ["src/routing/route-table.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // ハンドラが用意したストリームを取り出す箇所があるため。
      files: ["src/node.test.ts"],
      rules: {
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // 検証済み input の表明はこの境界に限る。requirement は宣言順に逐次解決するのが契約。
      files: [
        "src/endpoints/dispatch.ts",
        "src/endpoints/dispatch-index.ts",
        "src/endpoints/socket-dispatch.ts",
        "src/socket.ts",
      ],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/promise-function-async": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // Sequential requests are the subject: a duplicate must arrive after the first claim.
      files: [
        "src/idempotency.test.ts",
        "src/idempotency-edges.test.ts",
        "src/idempotency-fingerprint.test.ts",
      ],
      rules: {
        "no-await-in-loop": "off",
      },
    },
    {
      files: [
        "src/socket.test.ts",
        "src/socket-edges.test.ts",
        "src/socket-message-edges.test.ts",
        "src/response-headers-stream.test.ts",
        "src/response-headers-wire.test.ts",
      ],
      rules: {
        "max-params": "off",
        "no-shadow": "off",
      },
    },
    {
      // 入力のないエンドポイントの呼び出し型が空になること自体を検証するテスト。
      files: ["src/endpoint.test.ts", "src/no-content.test.ts"],
      rules: {
        "typescript/no-generated-empty-object-type": "off",
      },
    },
    {
      // Forged declarations reach these boundaries at runtime, so the checks
      // The types call unnecessary are the contract, and assertions stay here.
      files: [
        "src/build/openapi-decorations.ts",
        "src/build/openapi-input.ts",
        "src/build/openapi-parts.ts",
        "src/endpoints/body-webhook.ts",
        "src/endpoints/cors-declaration.ts",
        "src/endpoints/cors.ts",
        "src/endpoints/declaration-checks-headers.ts",
        "src/endpoints/declaration-checks.ts",
        "src/endpoints/declared-response.ts",
        "src/endpoints/dispatch.ts",
        "src/endpoints/endpoint-declaration.ts",
        "src/endpoints/endpoint-placement.ts",
        "src/endpoints/handler-result.ts",
        "src/endpoints/idempotency-declaration.ts",
        "src/endpoints/idempotency.ts",
        "src/endpoints/introspection.ts",
        "src/endpoints/rate-limit-declaration.ts",
        "src/endpoints/transport-declaration.ts",
        "src/endpoints/transport.ts",
        "src/endpoints/rate-limit.ts",
        "src/endpoints/socket-dispatch.ts",
        "src/routing/route-table.ts",
        "src/sse.ts",
        "src/testing.ts",
      ],
      rules: {
        "init-declarations": "off",
        "max-params": "off",
        "no-continue": "off",
        "require-await": "off",
        "typescript/await-thenable": "off",
        "typescript/consistent-return": "off",
        "typescript/explicit-function-return-type": "off",
        "typescript/method-signature-style": "off",
        "typescript/no-unnecessary-condition": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/require-await": "off",
        "typescript/strict-boolean-expressions": "off",
        "typescript/switch-exhaustiveness-check": "off",
      },
    },
    {
      // Closed declaration unions are walked exhaustively in these files.
      files: [
        "src/build/openapi-access.ts",
        "src/build/openapi-decorations.ts",
        "src/build/openapi-schema.ts",
        "src/endpoints/body.ts",
        "src/endpoints/declaration-checks.ts",
        "src/endpoints/idempotency-declaration.ts",
        "src/endpoints/rate-limit-declaration.ts",
        "src/endpoints/rate-limit.ts",
      ],
      rules: {
        complexity: "off",
        "default-case": "off",
        "init-declarations": "off",
        "max-params": "off",
        "no-continue": "off",
        "oxc/no-map-spread": "off",
        "require-await": "off",
        "typescript/consistent-return": "off",
        "typescript/no-redundant-type-constituents": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/switch-exhaustiveness-check": "off",
        "unicorn/no-array-callback-reference": "off",
        "unicorn/no-useless-undefined": "off",
      },
    },
    {
      // Rewrite coverage tests forge declarations and nest expectations.
      files: [
        "src/coverage-rewrite-a.test.ts",
        "src/coverage-rewrite-b.test.ts",
        "src/coverage-rewrite-c.test.ts",
        "src/coverage-rewrite-d.test.ts",
        "src/coverage-rewrite-e.test.ts",
        "src/coverage-rewrite-f.test.ts",
        "src/spec-rewrite.test.ts",
      ],
      rules: {
        "init-declarations": "off",
        "max-classes-per-file": "off",
        "max-lines-per-function": "off",
        "max-params": "off",
        "no-await-in-loop": "off",
        "no-constructor-return": "off",
        "typescript/explicit-function-return-type": "off",
        "typescript/no-extraneous-class": "off",
        "unicorn/consistent-function-scoping": "off",
        "unicorn/max-nested-calls": "off",
      },
    },
    {
      // Barrels and declaration boundaries re-export and walk closed unions.
      files: [
        "src/build/discovery.ts",
        "src/build/openapi-access.ts",
        "src/build/openapi.ts",
        "src/endpoints/body-webhook.ts",
        "src/endpoints/body.ts",
        "src/endpoints/cors-declaration.ts",
        "src/endpoints/cors.ts",
        "src/endpoints/declaration-checks-headers.ts",
        "src/endpoints/declaration-checks-schema.ts",
        "src/endpoints/declaration-state.ts",
        "src/endpoints/dispatch-input.ts",
        "src/endpoints/dispatch-shared.ts",
        "src/endpoints/endpoint-declaration-output.ts",
        "src/endpoints/endpoint-options.ts",
        "src/endpoints/endpoint.ts",
        "src/endpoints/file-bytes.ts",
        "src/endpoints/handler-result.ts",
        "src/endpoints/introspection.ts",
        "src/endpoints/json.ts",
        "src/endpoints/transport-declaration.ts",
        "src/endpoints/transport.ts",
        "src/endpoints/requirements.ts",
        "src/endpoints/socket-dispatch-input.ts",
        "src/endpoints/webhook-declaration.ts",
        "src/internal.ts",
        "src/routing/route-table.ts",
        "src/server/node.ts",
        "src/socket.ts",
      ],
      rules: {
        "init-declarations": "off",
        "max-params": "off",
        "no-await-in-loop": "off",
        "no-continue": "off",
        "no-nested-ternary": "off",
        "prefer-destructuring": "off",
        "require-await": "off",
        "typescript/explicit-function-return-type": "off",
        "typescript/method-signature-style": "off",
        "typescript/no-unnecessary-condition": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/prefer-optional-chain": "off",
        "typescript/promise-function-async": "off",
        "typescript/switch-exhaustiveness-check": "off",
        "unicorn/no-array-callback-reference": "off",
        "unicorn/no-array-for-each": "off",
        "unicorn/no-lonely-if": "off",
        "unicorn/prefer-export-from": "off",
        "unicorn/prefer-response-static-json": "off",
        "unicorn/prefer-ternary": "off",
      },
    },
    {
      files: [
        "src/coverage-rewrite-b.test.ts",
        "src/coverage-rewrite-c.test.ts",
        "src/coverage-rewrite-e.test.ts",
        "src/coverage-rewrite-f.test.ts",
        "src/spec-rewrite.test.ts",
      ],
      rules: {
        "no-promise-executor-return": "off",
        "unicorn/prefer-structured-clone": "off",
      },
    },
  ]),
  // 配布する入口は公開面と、生成エントリが使う組み立て・変換・アダプタ。
  pack: sharedPack([
    "src/index.ts",
    "src/build/discovery.ts",
    "src/build/routes-bin.ts",
    "src/server/node.ts",
    "src/internal.ts",
    "src/testing.ts",
  ]),
  run: {
    tasks: {
      // タスクの正本は package.json の scripts で、ここに同名タスクを置くと競合で落ちる。
      // ベンチだけ scripts に無いためここで足す。
      bench: {
        command:
          "node src/body.bench.ts && node src/dispatch.bench.ts && node src/hooks.bench.ts && node src/openapi.bench.ts && node src/sse.bench.ts",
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
        "src/ts-reset.d.ts",
        "src/build/routes-bin.ts",
        "src/env.ts",
        "src/server/node.ts",
        "src/endpoints/route-entry.ts",
        "src/endpoints/endpoint-options.ts",
      ],
    ),
  },
});
