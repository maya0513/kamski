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
      // 生成バンドルの形は契約で固定される動的境界。応答の書き込みは順序が要るため逐次にする。
      files: ["src/server/node.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "no-await-in-loop": "off",
      },
    },
    {
      // 静的候補は優先順に引くため逐次に解決する。
      files: ["src/server/cloudflare.ts"],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // コーデックの default export の形は各パッケージの契約で固定される。
      files: ["src/image-codecs.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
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
      files: [
        "src/client/islands.ts",
        "src/client/navigation.ts",
        "src/client/navigation-dom.ts",
        "src/client/spa.ts",
      ],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/unbound-method": "off",
        "no-console": "off",
      },
    },
    {
      // コレクション宣言の型と、ビルド時に検証済みの確定データの接続点。
      // 実行時検証を通した後の型表明はこの2ファイルに限る。
      files: ["src/content/declare.ts", "src/content/access.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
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
      files: ["src/render/markdown.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      files: ["src/client/server-client.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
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
      files: ["src/server/server-entry-module.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
  ]),
  // 配布する入口の一覧。package.json のサブパス export と対応する。
  pack: sharedPack([
    "src/index.ts",
    "src/internal.ts",
    "src/internal/build.ts",
    "src/internal/content.ts",
    "src/internal/dev.ts",
    "src/internal/i18n.ts",
    "src/internal/markdown.ts",
    "src/content.ts",
    "src/i18n.ts",
    "src/images.ts",
    "src/client/client.ts",
    "src/client/server-client.ts",
    "src/client/islands.ts",
    "src/client/navigation.ts",
    "src/client/api-client.ts",
    "src/client/form.ts",
    "src/client/hydration.ts",
    "src/client/frontend.ts",
    "src/client/jsx-runtime.ts",
    "src/serializer-format.ts",
    "src/render/island-trigger.ts",
    "src/render/markdown.ts",
    "src/server/node.ts",
    "src/server/cloudflare.ts",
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
    // 実行時コードを持たないファイルだけを除外する（barrel、型のみ、プロセスエントリのシム）。
    coverage: sharedCoverage(
      ["src/**/*.ts", "src/**/*.tsx"],
      [
        "src/index.ts",
        "src/public.ts",
        "src/internal.ts",
        "src/internal/build.ts",
        "src/internal/content.ts",
        "src/internal/dev.ts",
        "src/internal/i18n.ts",
        "src/internal/markdown.ts",
        "src/content.ts",
        "src/i18n.ts",
        "src/ts-reset.d.ts",
        "src/client/client.ts",
        "src/client/api-types.ts",
        "src/routing/runtime-result.ts",
      ],
    ),
  },
});
