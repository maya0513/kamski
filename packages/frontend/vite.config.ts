import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**"],
  },
  lint: {
    ignorePatterns: ["dist/**", "coverage/**", "test/fixtures/**"],
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
    // 強く設定する：Oxlint の全カテゴリを有効にする。個別の
    // ルールを切るのは以下だけ（それぞれ理由付き）、または cli/build/
    // Test の override 内だけ。docs/design.md（「lint 方針」）参照。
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
      // Off：短い名前（i、e、el）は小さいスコープでは慣用的。
      "id-length": "off",
      // Off：テストと名前の付いたローカル式の中の数値リテラルは、
      // 定数表にするより明確。
      "no-magic-numbers": "off",
      // Off：async/await そのものを禁じる。Promise チェーンの方が明確なわけではない。
      "no-async-await": "off",
      // Off：オプショナルチェーンは tsc が検査する慣用形。
      "no-optional-chaining": "off",
      // Off：オブジェクトの spread/rest は props と設定の慣用形。
      "no-rest-spread-properties": "off",
      // Off：すべてのパラメータに deep-readonly を強いる。DOM ノードや
      // Preact の vnode は自身の型ですらそれを使っていない。
      "prefer-readonly-parameter-types": "off",
      // Off：関数宣言を意図的に使う。ルールのデフォルトは関数式を
      // 求めるが、どちらが安全ということもない。
      "func-style": "off",
      // Off：モジュール内の宣言順は危険ではない。関数宣言は巻き上げ
      // られ、ヘルパーは API の下に置くのが自然。
      "no-use-before-define": "off",
      // Off：メンバー／キーの順序はフォーマットの領分で、oxfmt が持つ。
      "sort-imports": "off",
      "sort-vars": "off",
      "sort-keys": "off",
      "one-var": "off",
      // Off：小さい三項演算子は、このコードベースでは if/else の梯子より明確。
      "no-ternary": "off",
      // Off：null は利用する DOM/Preact の API 契約の一部。
      "no-null": "off",
      // Off：名前空間 import の教義は Node の名前付き import と衝突する。
      "import-style": "off",
      // Off ではなく予算化：実効ある複雑さの上限を保つ。
      "max-statements": ["error", { max: 50 }],
      "max-lines-per-function": ["error", { max: 150 }],
      complexity: ["error", { max: 20 }],
      "max-lines": ["error", { max: 400 }],
    },
    overrides: [
      {
        files: ["src/cli/cli.ts"],
        rules: {
          // CLI の console はそのユーザーインターフェースそのもの。
          "no-console": "off",
        },
      },
      {
        files: ["src/dev/dev.ts"],
        rules: {
          // Dev サーバのログはそのユーザーインターフェースそのもの（cli と同じ）。
          "no-console": "off",
          // 「!」はプロジェクト全体で禁止されているため、as の形を使う。
          "typescript/non-nullable-type-assertion-style": "off",
          // 生成されたサーババンドルは動的な境界で、その形は契約で
          // 固定されている（build の loadAppConfig と同じ事情）。
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/server/server.ts"],
        rules: {
          // 生成されたサーババンドルと listen 後のアドレスは動的な
          // 境界で、その形は契約で固定されている（dev と同じ事情）。
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          // 応答本体のストリーミング書き込みは、チャンクの順序が
          // 契約であるため逐次に行う。
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/build/build-helpers.ts"],
        rules: {
          // 走査はディレクトリを再帰的に逐次たどる（決定的な
          // 順序と比較的安価な IO のため、並行化しない）。
          "no-await-in-loop": "off",
          // 発見専用エントリを束ねたモジュールは動的 import で
          // 読み、その形は生成側（discoveryEntrySource）で固定
          // されている（build.ts の生成エントリと同じ事情）。
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/server/cloudflare.ts"],
        rules: {
          // 静的候補は順序に意味があるため、逐次に引く必要がある。
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/server/bun.ts"],
        rules: {
          // 生成されたサーババンドルと各ランタイムのグローバルは
          // 動的な境界で、その形は契約で固定されている
          // （server.ts と同じ事情）。
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/build/image-codecs.ts"],
        rules: {
          // @jsquash のコーデックモジュールは動的 import と手動
          // 初期化の境界であり、default export の形は各パッケージ
          // の契約で固定されている。
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/build/image-generation.ts"],
        rules: {
          // アプリ提供の変換器モジュールは動的 import で読み、
          // 取り出した候補は isTransformer で実行時に検証する
          // （build-helpers.ts の発見専用エントリと同じ事情）。
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/dev/dev-http.ts"],
        rules: {
          // Api の notes と skipped の報告はサーバのコンソールへ出す。
          "no-console": "off",
          // Node の http サーバが必ず設定する値（url）の表明が境界に要る。
          "typescript/no-unsafe-type-assertion": "off",
          // 「!」はプロジェクト全体で禁止されているため、as の形を使う。
          "typescript/non-nullable-type-assertion-style": "off",
          // 応答本体のストリーミング書き込みは、チャンクの順序が
          // 契約であるため逐次に行う（server.ts と同じ事情）。
          "no-await-in-loop": "off",
        },
      },
      {
        files: ["src/serializer.ts"],
        rules: {
          // Decode() は値 undefined を明示的に返さなければならない。
          // ルールが求める裸の return は consistent-return が禁じる。
          "unicorn/no-useless-undefined": "off",
        },
      },
      {
        files: ["src/client/client.ts"],
        rules: {
          // ハイドレーション境界は設計上動的：ペイロードの props は
          // 実行時に検証され（isPayloadEntry、オブジェクト検査）、
          // その後 never として型付けされた異種のコンポーネントに渡る。
          "typescript/no-unsafe-type-assertion": "off",
          // CSR ナビゲーションの fallback 自体の例外（二重障害）では
          // 受け先が残らないため、最後の受け皿として console に残す。
          "no-console": "off",
        },
      },
      {
        files: ["src/client/api-client.ts"],
        rules: {
          // 型付きクライアントの境界：宣言から導いた型（ApiClient<Map>）
          // と実行時の素の変換（ApiRequestInput）の接続はこのファイルの
          // 中の1点だけであり、表明はそこに限る。
          "typescript/no-unsafe-type-assertion": "off",
          // ApiError と ValidationError の継承関係そのものがこの
          // モジュールの主題であり、2クラスを1ファイルに置く。
          "max-classes-per-file": "off",
        },
      },
      {
        files: ["src/client/form.ts"],
        rules: {
          // 失敗の受け先である onError 自体の例外（二重障害）では
          // 受け先が残らないため、最後の受け皿として console に
          // 残すことがこのファイルの契約。
          "no-console": "off",
        },
      },
      {
        files: ["test/api-client.test.ts"],
        rules: {
          // 入力のないエンドポイントの呼び出し型が空の型になる
          // こと自体を検証するテストがあり、空の型への言及が
          // このファイルでは意図したものである。
          "typescript/no-generated-empty-object-type": "off",
        },
      },
      {
        files: ["src/build/build.ts"],
        rules: {
          // 生成されるエントリのソースには ${...} のリテラルコードが含まれる。
          "no-template-curly-in-string": "off",
          // Vite ビルドは逐次に実行しなければならない（作業ディレクトリを共有するため）。
          "no-await-in-loop": "off",
          // 設定の読み込みと生成されたサーバモジュールは動的な境界で、
          // その形は契約で固定されている（loadAppConfig の
          // LoadConfigFromFile についての注記を参照）。
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      {
        files: ["src/routing/manifest.ts"],
        rules: {
          // API ルートの契約は HTTP メソッド名（GET 等）を大文字の
          // 名前付き export とするため、コンストラクタと誤認する
          // ルール（new-cap）の例外をメソッド名だけに限る。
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
          // 生成されるエントリのソースには ${...} のリテラルコードが含まれる。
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
          // Serializer のテストは意図的に `undefined` を round-trip する。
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
      // Barrel（index.ts と internal.ts は再 export だけ）、型のみの
      // ファイル（ts-reset.d.ts と middleware.ts）、プロセスエントリの
      // シム（cli-entry.ts は単体テストではなく、ビルドされた bin 経由で
      // エンドツーエンドに exercised される）は、いずれもカバーすべき
      // 実行時コードを含まない。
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
