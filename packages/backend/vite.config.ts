import { defineConfig } from "vite-plus";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// リント方針は frontend と共通。
// ここには各設定の要点だけを書く。
export default defineConfig({
  fmt: {
    // 生成物と fixture は整形しない。
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**"],
  },
  lint: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**"],
    // 型感知に加えて型チェック自体も lint の一部にし、警告は残さない。
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
    // 全カテゴリを error にそろえ、切るルールは rules と overrides だけに限る。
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
      // Promise の取りこぼしと誤用は型で検出する。
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "typescript/await-thenable": "error",
      "typescript/method-signature-style": ["error", "method"],
      // ここから先は意図的に切るルール。tsc が上位互換になるもの、
      // フォーマッタの領分のもの、慣用と衝突するものに限る。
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
      // 複雑さは禁止ではなく上限で抑える。
      "max-statements": ["error", { max: 50 }],
      "max-lines-per-function": ["error", { max: 150 }],
      complexity: ["error", { max: 20 }],
      "max-lines": ["error", { max: 400 }],
    },
    // ファイル単位の逸脱は、境界の事情が本当に違う場所だけに置く。
    overrides: [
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
        files: ["src/endpoints/endpoint.ts"],
        rules: {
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
        },
      },
      {
        // 入力のないエンドポイントの呼び出し型が空になること自体を検証するテスト。
        files: ["test/endpoint.test.ts"],
        rules: {
          "typescript/no-generated-empty-object-type": "off",
        },
      },
      {
        // テストと bench は、非同期の形だけ借りるスタブ等を素直に書くため規律を緩める。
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
          "require-await": "off",
          "typescript/require-await": "off",
        },
      },
    ],
  },
  // 配布する入口は公開面と、生成エントリが使う組み立て・変換・アダプタ。
  pack: {
    entry: [
      "src/index.ts",
      "src/build/discovery.ts",
      "src/server/node.ts",
      "src/internal.ts",
      "src/sqlite/store.ts",
      "src/testing.ts",
    ],
    dts: true,
    format: "esm",
    fixedExtension: false,
  },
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
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // バレルと型のみのファイルは実行時コードを持たないため除外する。
      exclude: ["src/index.ts", "src/internal.ts", "src/ts-reset.d.ts"],
      // 全指標100%を下回ったら落とす。
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
