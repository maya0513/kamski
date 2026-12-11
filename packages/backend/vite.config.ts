import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は config/vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      // Worker env は動的境界であり、型の表明はバインディング取り出しの1か所に限る。
      // 遅延バインド用ストアの委譲は非同期の契約への同期実装である。
      files: ["src/bindings.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/no-unnecessary-type-parameters": "off",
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
      files: ["src/endpoints/endpoint.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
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
      // KV/D1/SQLite から読み戻す値はこのストア自身が直列化したものなので、型の表明は直列化の境界に限る。
      files: ["src/kv.ts", "src/d1.ts", "src/session-store.ts"],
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
      // 長さを確認済みのセグメントへの添字アクセスが境界に要る。
      files: ["src/routing/match.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "unicorn/prefer-code-point": "off",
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
          "node bench/body.bench.ts && node bench/dispatch.bench.ts && node bench/hooks.bench.ts && node bench/openapi.bench.ts && node bench/session.bench.ts && node bench/session-store.bench.ts && node bench/sse.bench.ts && node bench/validator.bench.ts",
      },
    },
  },
  test: {
    // バレルと型のみのファイルは実行時コードを持たないため除外する。
    coverage: sharedCoverage(
      ["src/**/*.ts"],
      ["src/index.ts", "src/internal.ts", "src/ts-reset.d.ts"],
    ),
  },
});
