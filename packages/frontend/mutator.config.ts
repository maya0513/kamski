import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートでも CI でもなく、指示があったときにだけローカルで回す。
// 既定の実行は差分スコープ（--since）か対象を絞った実行とし、全件実行は実行時間と
// .mutator キャッシュ保持のコストのため、意図的な実験・節目に限る。
// 常設の対象は「重要なコード」ではなく、黙って壊れてもっともらしい誤答を返しうる
// 純粋なロジックに絞る: シリアライザとルータ照合。
// アダプタ、dev サーバ、ビルド統括、CLI の scaffold、描画などの glue やノイズの
// 多い領域は統合テストで担保し、対象に含めない。
export default defineConfig({
  include: ["src/serializer.ts", "src/routing/router.ts"],
});
