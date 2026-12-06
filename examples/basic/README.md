# examples/basic

kamski の統合されたアプリ例。1つのアプリ・1つの設定・1つのサーバで、静的ページ、非同期 `load` による動的ページ、宣言型バックエンドのエンドポイント、island を扱う。

- ホームページ（`routes/index.tsx`）は静的ページで、`load` がビルド時に ctx から site 名を用意する。island は2つ（`Counter`：props に `Date` と `Map` が境界を越えて直列化される例、`HealthCheck`：ブラウザから `/api/health` を fetch する例）。`meta` export で description を出し、Counter には children として静的コンテンツを渡している（props にはならない）。全ページは `routes/_layout.tsx` に包まれる。
- `/about` は island なし（JavaScript を一切配信しない）。`/blog/[slug]` は `getStaticPaths` でパスを列挙し、データは `load` が用意する（getStaticPaths の担当は列挙だけ）。
- `/live` と `/users/[id]` は `prerender = false` のページで、ビルドでは出力されず、`kamski start` がリクエストごとに `load` → 描画を行う。`/users/[id]` の load は ctx の users から引き、未知の id には `notFound()` を返す。列挙されていない params でも load は動く。
- エンドポイントは `endpoints/` の宣言（`endpoint()`）が正本である：`GET /api/health`（公開、ctx を読む）、`POST /api/echo`（入力検証あり、失敗は 400）、`GET /api/me`（認証 requirement 付き、`Authorization: Bearer demo-token` が必要）。旧来の `routes/api` は廃止された。
- `kamski.server.ts` の `createCtx` が用意する ctx は、エンドポイントと全ページの load で共有される。
- `routes/_middleware.ts` はページ応答への介入だけを行う（`/teapot` を 418 で短絡し、それ以外では `x-example-middleware` ヘッダを付ける）。エンドポイントには適用されない。静的成果物にも適用されない。
- `routes/_404.tsx` が404ページになり、`public/` のファイル（robots.txt）はそのまま配信される。API の 404（宣言パスへのメソッド不一致など）は JSON で返る。

Cloudflare Workers 統合は未対応である：エンドポイントや load を使うこのアプリでは、Worker 出力は生成されず、ビルドが理由を報告する（Node 先行）。

```sh
pnpm install   # リポジトリルートで
pnpm run build # -> dist/
pnpm run dev   # dev サーバ（エンドポイントと動的ページも確認でき、island の編集は HMR で反映される）
pnpm run start # ランタイム（dist を静的優先で配信し、エンドポイントと /live・/users/[id] と middleware を実行）
```
