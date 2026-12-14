import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートでも CI でもなく、指示があったときにだけローカルで回す。
// 既定の実行は差分スコープ（--since）か対象を絞った実行とし、全件実行は実行時間と
// .mutator キャッシュ保持のコストのため、意図的な実験・節目に限る。
// 常設の対象は、黙って壊れてもっともらしい誤答を返しうる純粋なロジックに絞る:
// シリアライザ、ルータ照合、ページキャッシュストアの失効・タグ無効化・宣言解決、
// CSP・セキュリティヘッダーの組み立て、コンテンツコレクションの宣言検証、
// SPA の client 描画・遷移判定・params 照合、ページ宣言と load 結果の判定。
// 並行度は 4 を既定とする。Mutator の既定（CPU数の半分）より抑え、負荷による
// 判定汚染を避ける。
export default defineConfig({
  concurrency: 4,
  include: [
    "src/client/navigation-dom.ts",
    "src/client/navigation.ts",
    "src/client/server-client.ts",
    "src/client/route-table.ts",
    "src/client/spa.ts",
    "src/content/access.ts",
    "src/content/declare.ts",
    "src/render/markdown.ts",
    "src/routing/csp.ts",
    "src/routing/load.ts",
    "src/routing/navigation.ts",
    "src/routing/page-cache-d1.ts",
    "src/routing/page-cache-kv.ts",
    "src/routing/page-cache.ts",
    "src/routing/page-declaration.ts",
    "src/routing/page-response.ts",
    "src/routing/page-validation.ts",
    "src/routing/router.ts",
    "src/routing/security-headers.ts",
    "src/serializer-decode.ts",
    "src/serializer-format.ts",
    "src/serializer.ts",
    "src/sqlite/store.ts",
  ],
});
