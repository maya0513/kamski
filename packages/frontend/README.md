# kamski のフロントエンド（packages/frontend）

kamski のフロントエンド側コンポーネント `@kamski-js/frontend`。JSX（Preact）コンポーネントでページを描画し、JavaScript は island のためだけに配信する。バックエンド（`@kamski-js/backend`）のエンドポイント宣言と統合され、1つのアプリとしてビルド・配信できる。

設計の詳細は [docs/design.md](../../docs/design.md) にある。

## 要点

- 描画はページごとに SSG／SSR の2モード。`load` を持つページは `mode` 宣言が必須で、SSR のページとエンドポイントはランタイムが担い、アダプタは Node（`./server`）、Cloudflare Workers（`./cloudflare`）、Bun（`./bun`）がある。
- データの出所はサーバ側でのみ実行される `load` の1つに一本化されている。ページコンポーネントは同期の純粋な関数のままである。
- API はバックエンドの宣言（アプリ直下の `endpoints/`）に一本化され、宣言から型付きクライアント（`.kamski/client.ts`）を生成する。
- 公開面は `.`（利用者向け）とサブパス（`./client`、`./server`、`./cloudflare`、`./bun`、`./build`、`./dev`、`./vite`）に分かれる。生成コードが import する内部部品は `./internal` に分離してあり、利用者向けの API ではない。

## 動かし方

```sh
pnpm install   # リポジトリルートで
cd packages/frontend
pnpm exec vp check            # フォーマット + lint + 型
pnpm exec vp test --coverage  # 全テスト（カバレッジ100%ゲート）
```
