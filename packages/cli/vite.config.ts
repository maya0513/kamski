import { defineConfig } from "vite-plus";
import { sharedCoverage, sharedFmt, sharedLint, sharedPack } from "../../vite-shared.ts";

// Vite 本体・Vitest・Oxlint・Oxfmt・tsdown の設定はこの1本に集約する。
// 共通の方針は vite-shared.ts、ここにはパッケージ固有の差分だけを置く。
export default defineConfig({
  fmt: sharedFmt,
  lint: sharedLint([
    {
      // CLI の console 出力は利用者への表示そのもの。
      files: ["src/cli/cli.ts"],
      rules: {
        "no-console": "off",
      },
    },
    {
      // 開発サーバのログも表示そのもの。生成バンドルの読み込みは動的境界のため型表明も解く。
      files: [
        "src/dev/dev.ts",
        "src/dev/dev-build.ts",
        "src/dev/dev-build-phases.ts",
        "src/dev/dev-http.ts",
        "src/dev/dev-static.ts",
        "src/dev/dev-upgrade.ts",
        "src/dev/dev-watch.ts",
        "src/dev/dev-render.ts",
        "src/server/cloudflare-files.ts",
        "src/vite.ts",
      ],
      rules: {
        "no-console": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 走査は決定的な順序のため逐次。発見用エントリの形は生成側で固定される。
      files: [
        "src/build/build-helpers.ts",
        "src/build/build-output-phase.ts",
        "src/build/build-outputs.ts",
        "src/build/client-boundary.ts",
        "src/build/client-discovery.ts",
        "src/build/client-module.ts",
        "src/build/content-collections.ts",
        "src/build/endpoint-orphans.ts",
        "src/build/i18n-messages.ts",
        "src/build/plugin-outputs.ts",
        "src/build/pwa-output.ts",
        "src/build/shared.ts",
        "src/build/stylesheets.ts",
        "src/build/workers-variants.ts",
      ],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // Oxc の AST は型を持たない動的境界であり、ノードの形は検査側で確かめる。
      files: [
        "src/build/ast-node.ts",
        "src/build/client-boundary.ts",
        "src/build/client-module-check.ts",
        "src/build/content-validate.ts",
        "src/build/endpoint-orphans.ts",
        "src/build/generated-imports.ts",
        "src/build/parse-module.ts",
        "src/dev/dev-module-rewrite.ts",
        "src/dev/dev-refresh.ts",
      ],
      rules: {
        "require-await": "off",
        "typescript/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/no-non-null-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // アプリ提供の変換器は読み込み後に実行時検証するため、取り出しは型表明でよい。
      files: [
        "src/build/image-generation.ts",
        "src/build/image-cache.ts",
        "src/build/image-remote.ts",
        "src/build/image-transformer.ts",
        "src/build/image-transformer-hash.ts",
      ],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
      },
    },
    {
      // Name-keyed records start without a prototype so declared names stay own keys.
      files: ["src/build/yaml.ts"],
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
      files: ["src/build/image-pool.ts", "src/build/image-worker.ts"],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "unicorn/require-post-message-target-origin": "off",
      },
    },
    {
      // 生成ソースには ${...} のリテラルが入る。ビルドは作業ディレクトリを共有するため逐次。
      // 設定の読み込みは動的境界。
      files: [
        "src/build/build.ts",
        "src/build/plugin-outputs.ts",
        "src/build/prepare-plugins.ts",
        "src/build/vite-plugins.ts",
        "src/build/prepare-build.ts",
        "src/build/server-bundle.ts",
      ],
      rules: {
        "no-template-curly-in-string": "off",
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 生成エントリの書き出しは作業ディレクトリを共有するため逐次。Vite のビルド結果は形が固定される動的境界。
      files: ["src/build/build-outputs.ts", "src/build/client-assets.ts"],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // 生成されるエントリのソースには ${...} のリテラルコードが含まれる。
      files: [
        "src/build/cloudflare-config-sources.ts",
        "src/build/cloudflare-sources.ts",
        "src/build/framework-shim.ts",
        "src/build/page-cache-source.ts",
        "src/build/runtime-source.ts",
        "src/build/server-entry.ts",
        "src/build/generated-sources.ts",
        "src/build/entry-sources.ts",
      ],
      rules: {
        "no-template-curly-in-string": "off",
      },
    },
    {
      // Sequential build and dev passes share one work directory, and generated
      // Source builders nest conditional fragments by construction.
      files: ["src/build/*.ts", "src/cli/*.ts", "src/dev/*.ts", "src/server/*.ts"],
      rules: {
        complexity: "off",
        "typescript/explicit-function-return-type": "off",
        "typescript/explicit-module-boundary-types": "off",
        "eslint/init-declarations": "off",
        "eslint/max-statements": "off",
        "eslint/max-depth": "off",
        "eslint/max-params": "off",
        "eslint/no-await-in-loop": "off",
        "eslint/no-continue": "off",
        "eslint/no-empty": "off",
        "eslint/no-bitwise": "off",
        "eslint/no-empty-function": "off",
        "eslint/no-void": "off",
        "eslint/no-nested-ternary": "off",
        "eslint/prefer-destructuring": "off",
        "eslint/prefer-named-capture-group": "off",
        "eslint/require-await": "off",
        "typescript/no-unsafe-type-assertion": "off",
        "typescript/non-nullable-type-assertion-style": "off",
        "typescript/require-await": "off",
        "unicorn/max-nested-calls": "off",
        "unicorn/no-await-expression-member": "off",
        "unicorn/no-lonely-if": "off",
        "unicorn/no-nested-ternary": "off",
      },
    },
  ]),
  // 配布する入口の一覧。package.json のサブパス export と bin に対応する。
  pack: sharedPack([
    "src/index.ts",
    "src/build/build.ts",
    "src/build/image-worker.ts",
    "src/dev/dev.ts",
    "src/cli/cli.ts",
    "src/cli/cli-entry.ts",
    "src/vite.ts",
  ]),
  run: {
    tasks: {
      build: { command: "vp pack" },
      check: { command: "vp check" },
      test: { command: "vp test --coverage" },
      bench: {
        command: "node src/boundary.bench.ts && node src/content.bench.ts",
      },
    },
  },
  test: {
    globalSetup: ["./src/global.test-setup.ts"],
    // アプリビルドのキャッシュがワーカーに残るため、ファイルごとに分離する。
    isolate: true,
    // Dev watcher tests run real Vite servers and rebuilds, and parallel
    // Test files starve them past their rebuild waits.
    fileParallelism: false,
    // 実行時コードを持たないファイルだけを除外する（barrel、型のみ、プロセスエントリのシム）。
    coverage: sharedCoverage(
      ["src/**/*.ts", "src/**/*.tsx"],
      [
        "src/index.ts",
        "src/ts-reset.d.ts",
        "src/cli/cli-entry.ts",
        "src/build/image-worker.ts",
        "src/dev/dev-context.ts",
        "src/build/build-context.ts",
        "src/build/client-entry-sources.ts",
      ],
    ),
  },
});
