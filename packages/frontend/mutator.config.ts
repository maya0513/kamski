import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートでも CI でもなく、指示があったときにだけローカルで回す。
// 既定の実行は差分スコープ（--since）か対象を絞った実行とし、全件実行は実行時間と
// .mutator キャッシュ保持のコストのため、意図的な実験・節目に限る。
// 常設の対象は「重要なコード」ではなく、黙って壊れてもっともらしい誤答を返しうる
// 純粋なロジックに絞る: シリアライザ、ルータ照合、ページキャッシュストアの
// 失効・タグ無効化・宣言解決、SQLite スキーマ移行、workers 変種の差し替え判定、
// CSP・セキュリティヘッダーの組み立て、コンテンツコレクションの宣言検証・
// エントリ検証・参照解決と、その入力である YAML の解析。
// アダプタ、dev サーバ、CLI の scaffold、描画などの glue やノイズの多い領域は
// 統合テストで担保し、対象に含めない。ビルド統括も原則対象外だが、無言で
// 誤った保存先・変種を選ぶ page-cache-source と workers-variants は例外とする。
// 薄い IO 継ぎ目の sqlite/driver.ts は対象に含めない。
// 並行度は 4 を既定とする。frontend の4ファイル（page-cache-d1、page-cache-kv、
// SQLite の store/schema、351変異体）を cold cache で実測し、-j 1 が105秒、
// -j 2 が68秒、-j 4 が57秒で、判定は351件すべて一致した（2026-12-11）。
// Mutator の既定（CPU数の半分）より抑え、負荷による判定汚染を避ける。
export default defineConfig({
  concurrency: 4,
  include: [
    "src/build/content-collections.ts",
    "src/build/content-validate.ts",
    "src/build/page-cache-source.ts",
    "src/build/workers-variants.ts",
    "src/build/yaml.ts",
    "src/content/access.ts",
    "src/content/declare.ts",
    "src/record.ts",
    "src/routing/csp.ts",
    "src/routing/page-cache-kv.ts",
    "src/routing/page-cache-d1.ts",
    "src/routing/page-cache.ts",
    "src/routing/router.ts",
    "src/routing/security-headers.ts",
    "src/serializer-decode.ts",
    "src/serializer-format.ts",
    "src/serializer.ts",
    "src/schema-version.ts",
    "src/sqlite/schema.ts",
    "src/sqlite/store.ts",
  ],
});
