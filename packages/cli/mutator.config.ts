import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートでも CI でもなく、指示があったときにだけローカルで回す。
// 既定の実行は差分スコープ（--since）か対象を絞った実行とし、全件実行は実行時間と
// .mutator キャッシュ保持のコストのため、意図的な実験・節目に限る。
// ビルド統括は原則対象外だが、無言で誤った保存先・変種を選ぶ
// Page-cache-source と workers-variants、コンテンツ宣言検証と YAML 解析、
// ブラウザ境界検査、生成ソース（shell を含む）、キャッシュヘッダー、sitemap opt-in は例外とする。
// 並行度は 4 を既定とする。Mutator の既定（CPU数の半分）より抑え、負荷による
// 判定汚染を避ける。
export default defineConfig({
  concurrency: 4,
  include: [
    "src/build/client-boundary.ts",
    "src/build/client-entry-sources.ts",
    "src/build/content-collections.ts",
    "src/build/content-validate.ts",
    "src/build/generated-sources.ts",
    "src/build/headers-file.ts",
    "src/build/image-pool.ts",
    "src/build/image-variants.ts",
    "src/build/page-cache-source.ts",
    "src/build/sitemap.ts",
    "src/build/workers-variants.ts",
    "src/build/yaml.ts",
    "src/dev/dev-module-rewrite.ts",
    "src/dev/dev-watch.ts",
  ],
});
