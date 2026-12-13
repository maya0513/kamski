import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートでも CI でもなく、指示があったときにだけローカルで回す。
// 既定の実行は差分スコープ（--since）か対象を絞った実行とし、全件実行は実行時間と
// .mutator キャッシュ保持のコストのため、意図的な実験・節目に限る。
// 常設の対象は、黙って壊れてもっともらしい誤答を返しうる純粋なロジックに絞る:
// ゲート/ディスパッチ、セッション処理、SQLite/D1 セッションストアの失効・自己修復。
// 並行度は 4 を既定とする。Mutator の既定（CPU数の半分）より抑え、負荷による
// 判定汚染を避ける。
export default defineConfig({
  concurrency: 4,
  include: [
    "src/endpoints/**/*.ts",
    "src/routing/**/*.ts",
    "src/session.ts",
    "src/session-cookies.ts",
    "src/session-store.ts",
    "src/session-sliding.ts",
    "src/d1.ts",
    "src/sqlite/store.ts",
  ],
});
