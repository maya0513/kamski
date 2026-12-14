import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートでも CI でもなく、指示があったときにだけローカルで回す。
// 既定の実行は差分スコープ（--since）か対象を絞った実行とし、全件実行は実行時間と
// .mutator キャッシュ保持のコストのため、意図的な実験・節目に限る。
// 常設の対象は、黙って壊れてもっともらしい誤答を返しうる純粋なロジックに絞る:
// バリデータ、パス照合、出力宣言の判定、フック通知、失効追跡、SQLite スキーマ移行、認証戻り先の検証、バインディング判定。
// 薄い IO 継ぎ目の sqlite/driver.ts と Node アダプタは対象に含めない。
// 並行度は 4 を既定とする。Mutator の既定（CPU数の半分）より抑え、負荷による
// 判定汚染を避ける。
export default defineConfig({
  concurrency: 4,
  include: [
    "src/bindings.ts",
    "src/d1-migration.ts",
    "src/expiry-tracker.ts",
    "src/hooks.ts",
    "src/media-type.ts",
    "src/outputs.ts",
    "src/record.ts",
    "src/routing/**/*.ts",
    "src/schema-version.ts",
    "src/sqlite/schema.ts",
    "src/validation/**/*.ts",
  ],
});
