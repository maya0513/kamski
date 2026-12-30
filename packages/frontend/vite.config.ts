import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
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
        "no-console": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // デコードは undefined を値として明示的に返す必要がある。
      files: ["src/serializer.ts", "src/serializer-decode.ts", "src/serializer-format.ts"],
      rules: {
        "unicorn/no-useless-undefined": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // ペイロードは実行時検証の後に渡る動的境界。二重障害時の最後の受け皿として console を使う。
      files: [
        "src/client/islands.ts",
        "src/client/navigation.ts",
        "src/client/navigation-dom.ts",
        "src/client/spa.ts",
        "src/client/spa-prefetch.ts",
      ],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/unbound-method": "off",
        "no-console": "off",
      },
    },
    {
      // The sign-in form narrows the email field binding to its literal input type.
      files: ["src/client/auth.ts", "src/client/server-client.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // Route params and xml output reject control characters, so the matchers name that range directly.
      files: ["src/escape.ts", "src/routing/router.ts", "src/routing/route-pattern.ts"],
      rules: {
        "no-control-regex": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "unicorn/prefer-code-point": "off",
      },
    },
    {
      files: ["src/routing/page-input.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      files: ["src/routing/page-meta.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      files: ["src/client/api-types.ts"],
      rules: {
        "typescript/method-signature-style": "off",
        "typescript/no-generated-empty-object-type": "off",
      },
    },
    {
      // 宣言のない params と searchParams は空の型として表す。
      files: [
        "src/routing/load.ts",
        "src/routing/page-declaration.ts",
        "src/routing/page-link.ts",
        "src/testing.ts",
        "src/page-input.test.ts",
      ],
      rules: {
        "typescript/no-generated-empty-object-type": "off",
      },
    },
    {
      files: ["src/client/api-client.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["src/client/csrf-cookie.ts"],
      rules: {
        "unicorn/no-document-cookie": "off",
      },
    },
    {
      files: ["src/render/markdown.ts", "src/render/directives.ts"],
      rules: {
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // Name-keyed records start without a prototype so declared names stay own keys.
      files: [
        "src/plugin.ts",
        "src/render/frontmatter.ts",
        "src/render/slot.ts",
        "src/routing/security-headers.ts",
      ],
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
      // 検証失敗の応答形の判定は動的境界のため型表明を解く。
      files: ["src/client/api-error.ts"],
      rules: {
        "max-params": "off",
        "typescript/no-generated-empty-object-type": "off",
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
      files: [
        "src/api-client-dom.test.ts",
        "src/prefetch-behavior.test.tsx",
        "src/testing-dom.test.ts",
      ],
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
      files: ["src/client/form.ts", "src/client/form-attrs.ts"],
      rules: {
        "no-console": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 入力なしの呼び出し型が空の型になること自体を検証するテスト。
      files: [
        "src/api-client.test.ts",
        "src/api-client-idempotency.test.ts",
        "src/api-client-response-headers.test.ts",
      ],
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
    "src/internal/dev.ts",
    "src/internal/markdown.ts",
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
    "src/routes.ts",
  ]),
  run: {
    tasks: {
      build: { command: "vp pack" },
      check: { command: "vp check" },
      test: { command: "vp test --coverage" },
      bench: {
        command:
          "node src/cloudflare.bench.ts && node src/page-cache.bench.ts && node src/render.bench.ts && node src/router.bench.ts && node src/runtime.bench.ts && node src/serializer.bench.ts && node src/stream.bench.ts",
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
        "src/routes.ts",
        "src/internal.ts",
        "src/internal/build.ts",
        "src/internal/dev.ts",
        "src/internal/markdown.ts",
        "src/ts-reset.d.ts",
        "src/client/client.ts",
        "src/client/client-shared.ts",
        "src/client/api-types.ts",
        "src/routing/runtime-result.ts",
      ],
    ),
  },
});
