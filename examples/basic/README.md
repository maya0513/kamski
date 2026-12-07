# examples/basic

kamski の統合されたアプリ例。1つのアプリ・1つの設定・1つのサーバで、静的ページ、非同期 `load` による動的ページ、宣言型バックエンドのエンドポイント、island を扱う。

- ホームページ（`routes/index.tsx`）は静的ページで、`load` がビルド時に ctx から site 名を用意する。island は2つ（`Counter`：props に `Date` と `Map` が境界を越えて直列化される例、`HealthCheck`：ブラウザから `/api/health` を fetch する例）。全ページは `routes/_layout.tsx` に包まれる。
- `/about` は island なし（JavaScript を一切配信しない）。`/blog/[slug]` は `getStaticPaths` でパスを列挙し、データは `load` が用意する。
- `/live` と `/users/[id]` は `prerender = false` のページで、`kamski start` がリクエストごとに `load` → 描画を行う。`/users/[id]` の load は未知の id には `notFound()` を返す。
- エンドポイントは `endpoints/` の宣言（`endpoint()`）が正本である：`GET /api/health`（公開）、`POST /api/echo`（入力検証あり）、`GET /api/me`（認証 requirement 付き）。`kamski.server.ts` の `createCtx` が用意する ctx は、エンドポイントと全ページの load で共有される。
- `routes/_middleware.ts` はページ応答への介入だけを行う（エンドポイントと静的成果物には適用されない）。`routes/_404.tsx` が404ページになり、`public/` のファイルはそのまま配信される。API の 404 は JSON で返る。

Cloudflare Workers 向けの出力（`.kamski/cloudflare/`）も生成され、エンドポイントと load を含めて Node と同じ規則で動く。

```sh
pnpm install   # リポジトリルートで
pnpm run build # -> dist/
pnpm run dev   # dev サーバ（エンドポイントと動的ページも確認でき、island の編集は HMR で反映される）
pnpm run start # ランタイム（dist を静的優先で配信し、エンドポイントと動的ページと middleware を実行）
```
