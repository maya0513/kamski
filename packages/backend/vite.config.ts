import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は config/vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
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
      // 無効イベントを飛ばしながら次のイベントを引くため、pull 内の逐次 await が仕組みそのもの。
      files: ["src/sse.ts"],
      rules: {
        "no-await-in-loop": "off",
      },
    },
    {
      // 検証を通した input の組み立てが契約であり、型の表明はこの境界に限る。
      // JSON 応答の組み立ては全応答の経路であり、手組みの方が速いことを計測済み。
      files: ["src/endpoints/endpoint.ts", "src/endpoints/endpoint-declaration.ts"],
      rules: {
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
      files: ["test/openapi.test.ts", "test/openapi-sse.test.ts"],
      rules: {
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // セッション保存のメモリ実装と、Promise を返すだけの委譲は非同期の契約への同期実装である。
      files: ["src/session-store.ts", "src/session.ts", "src/session-cookies.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
    {
      // 署名検証は Promise をそのまま返す委譲であり、async ラッパーを挟まない。
      files: ["src/session-cookies.ts"],
      rules: {
        "typescript/promise-function-async": "off",
      },
    },
    {
      // 非同期の契約への同期実装であり、読み戻す値はこのストア自身が直列化したものなので、型の表明は直列化の境界に限る。
      files: ["src/sqlite/store.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["src/rate-limit.ts", "src/endpoints/rate-limit.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // D1/SQLite から読み戻す値はこのストア自身が直列化したものなので、型の表明は直列化の境界に限る。
      files: ["src/d1.ts", "src/session-store.ts"],
      rules: {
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
      files: ["test/node.test.ts"],
      rules: {
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // 検証済み input の表明はこの境界に限る。requirement は宣言順に逐次解決するのが契約。
      files: ["src/endpoints/dispatch.ts", "src/endpoints/dispatch-index.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // CBOR and WebAuthn authenticator data are byte formats, so bit operations and length-checked index assertions are the implementation. Endpoint schemas compose nested validator calls by declaration.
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
    {
      // 入力のないエンドポイントの呼び出し型が空になること自体を検証するテスト。
      files: ["test/endpoint.test.ts"],
      rules: {
        "typescript/no-generated-empty-object-type": "off",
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
    "src/sqlite/store.ts",
    "src/testing.ts",
  ]),
  run: {
    tasks: {
      // タスクの正本は package.json の scripts で、ここに同名タスクを置くと競合で落ちる。
      // ベンチだけ scripts に無いためここで足す。
      bench: {
        command:
          "node bench/body.bench.ts && node bench/dispatch.bench.ts && node bench/hooks.bench.ts && node bench/openapi.bench.ts && node bench/session.bench.ts && node bench/session-store.bench.ts && node bench/sse.bench.ts",
      },
    },
  },
  test: {
    // バレルと型のみのファイルは実行時コードを持たないため除外する。
    coverage: sharedCoverage(
      ["src/**/*.ts"],
      ["src/index.ts", "src/internal.ts", "src/ts-reset.d.ts", "src/build/routes-bin.ts"],
    ),
  },
});
