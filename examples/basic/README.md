# examples/basic

kamski の完全なアプリ例。ホームページには island が1つあり、その props には境界を越えて直列化される `Date` と `Map` が含まれる。`/about` は island なし（JavaScript を一切配信しない）。`/blog/[slug]` は `getStaticPaths` で展開される動的ルート。ホームページは `meta` export で description を出し、Counter には children として静的コンテンツを渡している（props にはならない）。全ページは `routes/_layout.tsx` に包まれる。`routes/api/hello.ts` は静的エンドポイントで、ビルド時に実行されて `dist/api/hello` に JSON が出力される。`routes/_404.tsx` が404ページになり、`public/` のファイル（robots.txt）はそのまま配信される。

`routes/live.tsx` は `prerender = false` のページで、ビルドでは出力されず、`kamski start` がリクエストごとに描く（ページは `request` を受け取る）。`routes/api/echo.ts` は GET が静的出力され、POST はランタイムでのみ実行される（201 と `x-example-echo` ヘッダ付きで本文を返す）。`routes/_middleware.ts` は `/teapot` を 418 で短絡し、それ以外では `x-example-middleware` ヘッダを付ける（静的成果物には適用されない）。

ビルドは `.kamski/cloudflare/` に Cloudflare Workers 用のエントリと wrangler 設定も生成する（同じアプリが Workers でも Node と同じ契約で動き、celld で検証済み。デプロイ自体はフレームワークの範囲外）。

```sh
pnpm install   # リポジトリルートで
pnpm run build # -> dist/
pnpm run dev   # dev サーバ（island の編集は HMR で反映され、他の変更は再ビルド＋再読み込み）
pnpm run start # ランタイム（dist を静的優先で配信し、/live と POST /api/echo と middleware を実行）
```
