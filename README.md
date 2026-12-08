# kamski

小さなフルスタック Web フレームワーク。JSX（Preact）コンポーネントでページを書き、描画はページごとに SSG／SSR の2モード、JavaScript は island のためだけに配信する。Node/pnpm 上で動く。個々の決定はその都度検討し、先行するフレームワーク（Astro、Fresh、mizchi/sol）が良い答えを持っているところからは、その旨を明記して借りている。

ページは `mode` 宣言で SSG（ビルド時に描く）か SSR（リクエストごとに描く）かを選び、`load` を持つページでは宣言が必須になる。SSR のページとエンドポイントはランタイムが担う（アダプタは Node、Cloudflare Workers、Bun）。API はバックエンドのエンドポイント宣言に一本化されており、ページ側の api ルートは持たない。設計は [docs/design.md](docs/design.md) にある。

## クイックスタート

```tsx
// routes/index.tsx
import Counter from "../islands/Counter.tsx";

export default function Home() {
  return (
    <main>
      <h1>hello</h1>
      <Counter initial={5} since={new Date()} tags={new Map([["a", "b"]])} />
    </main>
  );
}
```

```tsx
// islands/Counter.tsx
import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number; since: Date; tags: Map<string, string> }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
```

```sh
kamski build   # -> dist/（island のないページは JavaScript を一切配信しない）
kamski dev     # dev サーバ（リクエストごとに描画。island の編集は HMR、他は再読み込み）
kamski start   # ランタイム（dist の静的成果物と SSR ページ、エンドポイントを実行。127.0.0.1:8080）
```

設定が必要なら `kamski.config.ts` に置く（`defineConfig`）。動的ルートは `getStaticPaths` でパスを列挙し、データは `load` が用意する。レイアウトは `routes/_layout.tsx`、API はアプリ直下の `endpoints/` にエンドポイント宣言で置き、宣言から型付きクライアントが `.kamski/client.ts` に生成される。Markdown ページは `routes/` に `.md` を置く。ルートの型は `.kamski/types.d.ts` に生成される。完全なアプリは `examples/basic`、その他の形は `packages/frontend/test/fixtures` を参照。

## リポジトリ構成

- `packages/frontend` — フロントエンド側（`@kamski-js/frontend`。serializer、island、ビルド、CLI）、テスト（カバレッジ100%ゲート）、ベンチマーク
- `packages/backend` — バックエンド側（`@kamski-js/backend`。宣言スタイルのエンドポイント、自前バリデータ、静的ディスパッチ表）。設計は `docs/backend-design.md`
- `examples/basic` — CLI 経由でエンドツーエンドにビルドできる小さなアプリ
- `site` — `docs/design.md` を正本として kamski 自身でビルドするドキュメントサイト（ドッグフーディング）
- `proofs` — serializer とバックエンドの関所の Lean 4 モデルと証明（証明の範囲は `proofs/README.md` に明記）
- `docs/design.md` — 設計の要点と判断の理由

## 開発

ツールチェーン：mise（Node lts、pnpm latest、Lean 用に elan）、タスクランナーは pnpm 経由の Vite+。

```sh
mise install
pnpm install
pnpm --filter @kamski-js/frontend exec vp check          # フォーマット + lint + 型
pnpm --filter @kamski-js/frontend exec vp test --coverage
pnpm --filter @kamski-js/frontend exec vp run bench
cd proofs && lake build                      # ~/.elan/bin を PATH に通すこと
```
