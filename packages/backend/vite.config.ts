import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**", "examples/basic/.generated/**"],
  },
  lint: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**", "examples/basic/.generated/**"],
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
    // 強く設定する：Oxlint の全カテゴリを有効にする（本体 packages/frontend
    // と同じ方針）。個別のルールを切るのは以下だけ（それぞれ理由付き）、
    // または override 内だけ。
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
      // Off：strict + noUncheckedIndexedAccess の tsc が上位互換。
      "no-undef": "off",
      // Off：exactOptionalPropertyTypes の下では `undefined` は
      // 第一級の値であり、リテラルを禁じても何も得られない。
      "no-undefined": "off",
      // Off：短い名前は小さいスコープでは慣用的。
      "id-length": "off",
      // Off：テストと名前の付いたローカル式の中の数値リテラルは、
      // 定数表にするより明確。
      "no-magic-numbers": "off",
      // Off：async/await そのものを禁じる。Promise チェーンの方が明確なわけではない。
      "no-async-await": "off",
      // Off：オプショナルチェーンは tsc が検査する慣用形。
      "no-optional-chaining": "off",
      // Off：オブジェクトの spread/rest は設定と検証結果の慣用形。
      "no-rest-spread-properties": "off",
      // Off：すべてのパラメータに deep-readonly を強いる。
      "prefer-readonly-parameter-types": "off",
      // Off：関数宣言を意図的に使う。
      "func-style": "off",
      // Off：モジュール内の宣言順は危険ではない。
      "no-use-before-define": "off",
      // Off：メンバー／キーの順序はフォーマットの領分で、oxfmt が持つ。
      "sort-imports": "off",
      "sort-vars": "off",
      "sort-keys": "off",
      "one-var": "off",
      // Off：小さい三項演算子は、このコードベースでは if/else の梯子より明確。
      "no-ternary": "off",
      // Off：null は検証対象の値そのもの（JSON の null）として使う。
      "no-null": "off",
      // Off：名前空間 import の教義は Node の名前付き import と衝突する。
      "import-style": "off",
      // Off ではなく予算化：実効ある複雑さの上限を保つ（本体と同じ値）。
      "max-statements": ["error", { max: 50 }],
      "max-lines-per-function": ["error", { max: 150 }],
      complexity: ["error", { max: 20 }],
      "max-lines": ["error", { max: 400 }],
    },
    overrides: [
      {
        files: ["src/endpoints/endpoint.ts"],
        rules: {
          // 型の消去の境界：dispatcher が検証を通した input を組み立てる
          // ことが契約であり、表明（unknown から InputOf<S> への変換）は
          // このファイルの endpoint() の中に限る。
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/build/openapi.ts"],
        rules: {
          // SchemaDescription は閉じた union であり、switch は全 kind を
          // 型検査の保証のもとで尽くしているため、到達しない default は
          // 置かず、関数の終わりにも到達しない。
          "default-case": "off",
          "typescript/consistent-return": "off",
        },
      },
      {
        files: ["test/openapi.test.ts"],
        rules: {
          // 生成文書の走査では、存在を確認済みのパスを as で取り出す
          // 形が素直であり、! への書き換えは行わない。
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["src/validation/composite.ts"],
        rules: {
          // 合成の境界：実行時の検査が型の根拠であり、表明は推論の
          // 接続点（object の結果と union の一致値）に限る。
          "typescript/no-unsafe-type-assertion": "off",
          // 宣言マージ：v は const と型名前空間を同名で持ち、v.Infer を提供する。
          // 名前空間は型だけに使い、実行時の値を持たない。
          "no-redeclare": "off",
          "typescript/no-namespace": "off",
        },
      },
      {
        files: ["src/memory-ctx.ts"],
        rules: {
          // メモリ上のスタブは、非同期の契約（UsersStore）に対して
          // 同期データで答えるのが仕事であり、await を含まない async
          // がこのファイルでは正しい形。
          "require-await": "off",
          "typescript/require-await": "off",
        },
      },
      {
        files: ["src/session.ts"],
        rules: {
          // メモリ上の SessionStore スタブは context.ts のスタブと
          // 同じ事情（非同期の契約に同期データで答えるのが仕事）。
          "require-await": "off",
          "typescript/require-await": "off",
        },
      },
      {
        files: ["src/build/discovery.ts"],
        rules: {
          // ファイル名の形は分割と照合で保証した後に読む（本体 build.ts
          // と同じ事情）。
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          // 発見は決定的な順序と、失敗したファイルの特定のために
          // 逐次 import する。
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/routing/route-table.ts"],
        rules: {
          // 表のデータと宣言の対応は、同じ discovered から組み立てる
          // ことで保証される（build.ts から移した createRouteEntries
          // の事情）。
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["src/server/node.ts"],
        rules: {
          // Node:http の境界では、method / url / address は Node が必ず設定
          // する値であり、形は契約で固定されている。本体の server.ts と
          // 同じ事情である。
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          // 応答本体のストリーミング書き込みは、チャンクの順序が
          // 契約であるため逐次に行う。
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["test/node.test.ts"],
        rules: {
          // ハンドラが用意したストリームをテスト側で取り出す箇所では、
          // 存在を確認したうえでの as が素直な形である。
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["src/endpoints/dispatch.ts"],
        rules: {
          // 長さを確認済みのパスセグメントの添字アクセスが境界に要る。
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          // Requirement は宣言した順に逐次解決するのが契約であり、
          // 並行化はしない。
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/routing/match.ts"],
        rules: {
          // 長さを確認済みのパスセグメントの添字アクセスが境界に要る
          // （dispatcher から切り出した照合部品も同じ事情）。
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
        },
      },
      {
        files: ["test/endpoint.test.ts"],
        rules: {
          // 宣言のないエンドポイントの呼び出し入力が空の型に
          // なること自体を検証するテストがあり、空の型への言及が
          // このファイルでは意図したものである。
          "typescript/no-generated-empty-object-type": "off",
        },
      },
      {
        files: ["examples/basic/main.ts"],
        rules: {
          // 起動ログはこの例のユーザーインターフェースそのもの。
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
          // テストと例のスタブ／ハンドラは、非同期の形だけが必要で
          // 中身は同期のことが多い。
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
      // Build / check / test は package.json の scripts が正本であり、
      // ここで同名タスクを定義するとタスクグラフの読み込み自体が
      // 競合で落ちる。bench だけは scripts に無いためここで足す。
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
      // Index.ts は再 export だけの barrel、ts-reset.d.ts は型のみ。
      // いずれもカバーすべき実行時コードを含まない。
      exclude: ["src/index.ts", "src/ts-reset.d.ts"],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
