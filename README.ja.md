# kamski

[English](README.md) | [日本語](README.ja.md)

kamski は、宣言で組み立てるフルスタック Web フレームワークです。ページは描画方法と遷移方法を宣言し、API は入力・出力・認証を宣言します。フロントエンドとバックエンドは一つのアプリとして連携し、それぞれ単独でも使えます。

kamski は開発中の pre-1.0 ソフトウェアです。

## 特徴

- **ページ** — Preact による JSX ページを、ビルド時、サーバーでのリクエストごと、ブラウザのいずれかで描画します。JavaScript はアイランドとブラウザ描画ページにだけ送られます。
- **遷移** — 通常のドキュメント遷移、HTML の差し替え遷移、SPA 遷移をページごとに宣言します。
- **エンドポイント** — 検証される入力と出力、明示的な認証、生成される型付きクライアントとフォーム、OpenAPI 生成を備えたバックエンド API を宣言します。
- **コンテンツ** — 型付き参照を持つ Markdown とデータのコレクション、画像最適化、サイトマップと RSS の生成、国際化に対応します。
- **サーバー機能** — セッション、CSRF 対策、レート制限、ページキャッシュ、ストリーミング描画、型付き SSE、WebSocket、バックグラウンドジョブ、ファイルストレージ、ログやメトリクスのためのフックを用意します。
- **デプロイ** — Node.js ランタイムと、生成される Cloudflare Workers 向け出力に対応します。ストアにはメモリ、SQLite、D1、Workers KV を使えます。

## クイックスタート

リポジトリをクローンし、依存関係をインストールします。

```sh
git clone https://github.com/maya0513/kamski.git
cd kamski
pnpm install
pnpm build
```

サンプルアプリケーションの一つを起動します。

```sh
pnpm --filter @kamski-dogfooding/articles run dev
```

CLI で新しいアプリケーションを作成します。

```sh
kamski new my-app
cd my-app
pnpm install
pnpm dev
```

通常のアプリケーションコマンドは次の通りです。

```sh
pnpm dev     # 開発サーバー
pnpm build   # 本番ビルド
pnpm start   # 本番ビルドの配信
pnpm check   # 生成クライアントの検査
```

## ページ

各ページは JSX コンポーネントです。ページ宣言で描画モードとデータ取得方法を宣言します。

```tsx
// routes/index.tsx
import { definePage, type PageProps } from "@kamski-js/frontend";

export const page = definePage({
  render: "server",
  load: async () => ({ message: "Hello from kamski" }),
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{props.message}</h1>
    </main>
  );
}
```

ページのインタラクティブな部分は、アイランドアーキテクチャのアイランドとして切り出します。各アイランドはハイドレーションのタイミングを宣言します。

```tsx
// islands/Counter.tsx
import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
```

## エンドポイント

各 API エンドポイントは、メソッド、パス、入力、出力、認証を宣言します。型付きクライアントも同じ宣言から生成されます。

```ts
// endpoints/echo.ts
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ message: v.string() }) },
    method: "POST",
    output: v.object({ message: v.string() }),
    path: "/api/echo",
  },
  async (input) => ({ message: input.body.message }),
);
```

## 例

[`dogfooding/`](dogfooding/) ディレクトリには、動作するサンプルアプリケーションがあります。英日対応の記事サイト、商品カタログ、ショップ、ライブボード、写真投稿アプリ、管理コンソール、図書館、コミュニティホールの予約アプリです。さらに、Hono、Astro、Tailwind CSS、外部の OpenAPI 型生成と組み合わせたアプリケーションが4つあります。

## パッケージ

| パッケージ | 役割 |
| --- | --- |
| `@kamski-js/cli` | `kamski` コマンド、新規アプリ作成、ビルド、開発サーバー |
| `@kamski-js/frontend` | ページ、アイランド、遷移、描画、生成クライアント |
| `@kamski-js/backend` | エンドポイント宣言、リクエスト処理、SSE、WebSocket、OpenAPI |
| `@kamski-js/auth` | セッション、CSRF 対策、認証機能 |
| `@kamski-js/content` | コンテンツコレクションと検索 |
| `@kamski-js/i18n` | ロケール、メッセージ、書式設定 |
| `@kamski-js/images` | 画像変換とレスポンシブ画像生成 |
| `@kamski-js/stores` | セッション、ページキャッシュ、レート制限、オブジェクトストア |
| `@kamski-js/validation` | スキーマ宣言と検証 |
| `@kamski-js/core` | 共通ランタイム |

## 開発

```sh
pnpm install
pnpm build
pnpm check
pnpm typecheck
pnpm test
pnpm test:browser
pnpm check:models
```

テストスイートが仕様です。パッケージ、サンプルアプリケーション、実ブラウザでの振る舞い、一部の状態遷移に対する有界モデル検査を扱います。

## ライセンス

MIT。[LICENSE](LICENSE) を参照してください。
