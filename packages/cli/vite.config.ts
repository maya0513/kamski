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
      files: ["src/dev/dev.ts", "src/dev/dev-build.ts", "src/dev/dev-reloader.ts"],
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
        "src/build/client-module.ts",
        "src/build/endpoint-orphans.ts",
      ],
      rules: {
        "no-await-in-loop": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      // Oxc の AST は型を持たない動的境界であり、ノードの形は検査側で確かめる。
      files: [
        "src/build/client-module-check.ts",
        "src/build/endpoint-orphans.ts",
        "src/build/parse-module.ts",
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
    // 実行時コードを持たないファイルだけを除外する（barrel、型のみ、プロセスエントリのシム）。
    coverage: sharedCoverage(
      ["src/**/*.ts", "src/**/*.tsx"],
      [
        "src/index.ts",
        "src/ts-reset.d.ts",
        "src/cli/cli-entry.ts",
        "src/build/image-worker.ts",
        "src/dev/dev-context.ts",
      ],
    ),
  },
});
