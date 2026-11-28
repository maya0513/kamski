# kamski ドキュメントサイト

kamski 自身でビルドする、kamski の設計ドキュメントのサイトです
（ドッグフーディング）。置き場所が `examples/` ではなくリポジトリ直下の
`site/` なのは、利用者向けの例ではなくプロジェクト自身のサイトだからです。

## 正本と生成の仕組み

内容の正本は [`docs/design.md`](../docs/design.md) で、このサイト側に
本文は持ちません。`prepare.mjs` が design.md を読み、

- 冒頭部と目次から `routes/index.md`
- `##` 節ごとに `routes/<スラッグ>.md`（frontmatter の `title` 付き）

を生成します。生成した `routes/*.md` はコミットしません
（`site/.gitignore`）。節の見出しとスラッグの対応は `prepare.mjs` の
`slugs` だけにあり、design.md に未知の節が増えると生成はエラーで
止まります。手書きなのはレイアウト（`routes/_layout.tsx`）と
404 ページだけです。

## 動かし方

リポジトリのルートで依存を入れてから（`pnpm install`）、この
ディレクトリで実行します。

- ビルド: `pnpm build`（ページ生成 → `kamski build`）
- 本番サーバ（Node アダプタ）: `pnpm start`（127.0.0.1:8080）
- 開発サーバ: `pnpm dev`（127.0.0.1:5173）

ビルドすると Cloudflare Workers 向けの成果物も `.kamski/cloudflare/` に
生成されます。デプロイはフレームワークの範囲外で、wrangler や celld 等で
行います。
