import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../config/vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は config/vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      // 非同期の契約への同期実装であり、読み戻す値はこのストア自身が直列化したものなので、型の表明は直列化の境界に限る。
      files: [
        "src/sqlite/store.ts",
        "src/routing/page-cache-kv.ts",
        "src/routing/page-cache-d1.ts",
      ],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // メモリ実装も非同期の契約への同期実装である。
      files: ["src/routing/page-cache.ts"],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // CLI の console 出力は利用者への表示そのもの。
      files: ["src/cli/cli.ts"],
      rules: {
        "no-console": "off",
      },
    },
    {
      // 開発サーバのログも表示そのもの。生成バンドルの読み込みは動的境界のため型表明も解く。
      files: ["src/dev/dev.ts", "src/dev/dev-build.ts"],
      rules: {
        "no-console": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 生成バンドルの形は契約で固定される動的境界。応答の書き込みは順序が要るため逐次にする。
      files: ["src/server/node.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // 走査は決定的な順序のため逐次。発見用エントリの形は生成側で固定される。
      files: ["src/build/build-helpers.ts", "src/build/client-module.ts"],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 静的候補は優先順に引くため逐次に解決する。
      files: ["src/server/cloudflare.ts"],
      rules: {
        "no-await-in-loop": "off",
      },
    },
    {
      // ランタイムのグローバルは動的境界のため型表明を解く。
      files: ["src/server/bun.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // コーデックの default export の形は各パッケージの契約で固定される。
      files: ["src/build/image-codecs.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // アプリ提供の変換器は読み込み後に実行時検証するため、取り出しは型表明でよい。
      files: ["src/build/image-generation.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 報告はコンソールが受け先。Node が必ず設定する値と逐次書き込みのための解禁。
      files: ["src/dev/dev-http.ts"],
      rules: {
        "no-console": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // デコードは undefined を値として明示的に返す必要がある。
      // エラー型2つは継承関係そのものが主題のため同居させる。
      files: ["src/serializer.ts", "src/serializer-format.ts"],
      rules: {
        "unicorn/no-useless-undefined": "off",
        "max-classes-per-file": "off",
      },
    },
    {
      // ペイロードは実行時検証の後に渡る動的境界。二重障害時の最後の受け皿として console を使う。
      files: ["src/client/islands.ts", "src/client/navigation.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-console": "off",
      },
    },
    {
      // 宣言由来の型と実行時の変換の接続点はこのファイルの1か所だけ。
      // CSRF トークンの読み取りは document.cookie が仕組みそのもの。
      files: ["src/client/api-client.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "unicorn/no-document-cookie": "off",
      },
    },
    {
      // エラー型2つは継承関係そのものが主題のため同居させる。
      // 検証失敗の応答形の判定は動的境界のため型表明を解く。
      files: ["src/client/api-error.ts"],
      rules: {
        "max-classes-per-file": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["src/client/jsx-runtime.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // ページ単位のレジストリは globalThis 上の動的境界で、形はこのモジュールが固定する。
      files: ["src/client/shared-state.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 長さを確認済みのセグメントと索引済み候補への添字アクセスが境界に要る。
      files: ["src/routing/router.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // 完了順キューへの登録と逐次排出が仕組みそのもの。outcome は失敗も値として返すため取りこぼしにならない。
      files: ["src/render/stream.ts"],
      rules: {
        "no-await-in-loop": "off",
        "no-loop-func": "off",
        "no-void": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // ブラウザの Cookie の振る舞いを再現するため、テストでは document.cookie を直接読み書きする。
      files: ["test/api-client-dom.test.ts", "test/testing-dom.test.ts"],
      rules: {
        "unicorn/no-document-cookie": "off",
      },
    },
    {
      // CSRF トークンの Cookie を document.cookie へ写し取るのが、このテスト支援モジュールの仕組みそのもの。
      files: ["src/testing.ts"],
      rules: {
        "unicorn/no-document-cookie": "off",
      },
    },
    {
      // 失敗の受け先自体の例外では、最後の受け皿として console に残す。
      // フォーム値の型付けは宣言由来の型と実行時の収集の接続点で、型表明はそこの1か所に限る。
      files: ["src/client/form.ts"],
      rules: {
        "no-console": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 入力なしの呼び出し型が空の型になること自体を検証するテスト。
      files: ["test/api-client.test.ts"],
      rules: {
        "typescript/no-generated-empty-object-type": "off",
      },
    },
    {
      // 生成ソースには ${...} のリテラルが入る。ビルドは作業ディレクトリを共有するため逐次。
      // 設定の読み込みは動的境界。
      files: ["src/build/build.ts", "src/build/prepare-build.ts", "src/build/server-bundle.ts"],
      rules: {
        "no-template-curly-in-string": "off",
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 生成エントリの書き出しは作業ディレクトリを共有するため逐次。Vite のビルド結果は形が固定される動的境界。
      files: ["src/build/build-outputs.ts"],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // ルートの契約がメソッド名を大文字の名前付き export にするため、その名前だけ例外にする。
      // ページモジュールの集約点では、props がページごとに異なる default の変換が1か所だけ残る。
      files: ["src/routing/manifest.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "new-cap": [
          "error",
          {
            capIsNewExceptions: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
          },
        ],
      },
    },
    {
      // 生成バンドルの export 形は動的境界で、検証を通した後の型表明が要る。
      files: ["src/build/server-entry-module.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 生成されるエントリのソースには ${...} のリテラルコードが含まれる。
      files: [
        "src/build/server-entry.ts",
        "src/build/generated-sources.ts",
        "src/build/entry-sources.ts",
        "src/build/runtime-source.ts",
      ],
      rules: {
        "no-template-curly-in-string": "off",
      },
    },
  ]),
  // 配布する入口の一覧。package.json のサブパス export と対応する。
  pack: sharedPack([
    "src/index.ts",
    "src/internal.ts",
    "src/client/client.ts",
    "src/client/islands.ts",
    "src/client/navigation.ts",
    "src/client/api-client.ts",
    "src/client/form.ts",
    "src/client/shared-state.ts",
    "src/client/hydration.ts",
    "src/client/frontend.ts",
    "src/client/jsx-runtime.ts",
    "src/serializer-legacy.ts",
    "src/serializer-format.ts",
    "src/render/island-trigger.ts",
    "src/render/markdown.ts",
    "src/vite.ts",
    "src/build/build.ts",
    "src/dev/dev.ts",
    "src/server/node.ts",
    "src/server/cloudflare.ts",
    "src/server/bun.ts",
    "src/cli/cli.ts",
    "src/cli/cli-entry.ts",
    "src/testing.ts",
    "src/sqlite/store.ts",
  ]),
  run: {
    tasks: {
      build: { command: "vp pack" },
      check: { command: "vp check" },
      test: { command: "vp test --coverage" },
      bench: {
        command:
          "node bench/cloudflare.bench.ts && node bench/page-cache.bench.ts && node bench/page-cache-store.bench.ts && node bench/render.bench.ts && node bench/router.bench.ts && node bench/runtime.bench.ts && node bench/serializer.bench.ts && node bench/stream.bench.ts",
      },
    },
  },
  test: {
    // DOM が要るテストは、各ファイル冒頭の @vitest-environment ディレクティブで指定する。
    globalSetup: ["./test/global-setup.ts"],
    // 実行時コードを持たないファイルだけを除外する（barrel、型のみ、プロセスエントリのシム）。
    coverage: sharedCoverage(
      ["src/**/*.ts", "src/**/*.tsx"],
      [
        "src/index.ts",
        "src/internal.ts",
        "src/ts-reset.d.ts",
        "src/cli/cli-entry.ts",
        "src/routing/middleware.ts",
        "src/client/client.ts",
        "src/client/api-types.ts",
        "src/dev/dev-context.ts",
        "src/routing/runtime-result.ts",
      ],
    ),
  },
});
