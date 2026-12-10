import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートでも CI でもなく、指示があったときにだけローカルで回す。
// 既定の実行は差分スコープ（--since）か対象を絞った実行とし、全件実行は実行時間と
// .mutator キャッシュ保持のコストのため、意図的な実験・節目に限る。
// 常設の対象は「重要なコード」ではなく、黙って壊れてもっともらしい誤答を返しうる
// 純粋なロジックに絞る: ゲート/ディスパッチ、パス照合、バリデータ、セッション処理、
// SQLite/KV/D1 セッションストアの失効・自己修復・スキーマ移行判定。
// 薄い IO 継ぎ目の sqlite/driver.ts は対象に含めない。
// アダプタやビルド統括などの glue は統合テストで担保し、対象に含めない。
export default defineConfig({
  include: [
    "src/endpoints/**/*.ts",
    "src/routing/**/*.ts",
    "src/validation/**/*.ts",
    "src/session.ts",
    "src/kv.ts",
    "src/d1.ts",
    "src/sqlite/schema.ts",
    "src/sqlite/store.ts",
  ],
});
