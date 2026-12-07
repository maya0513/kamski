# kamski

小さな Web フレームワーク。JSX（Preact）コンポーネント、デフォルトで静的出力、JavaScript は island のためだけに配信する。Node/pnpm 上で動く。個々の決定はその都度検討し、先行するフレームワーク（Astro、Fresh、mizchi/sol）が良い答えを持っているところからは、その旨を明記して借りている。

出力は SSG が基本で、`prerender = false` のルートとエンドポイントを担うランタイムが別レイヤとしてある（アダプタは Node、Cloudflare Workers、Bun。ビルドが `.kamski/cloudflare/` に Worker エントリと wrangler 設定を生成し、デプロイは外部で行う）。API はバックエンドのエンドポイント宣言に一本化されており、ページ側の api ルートは持たない。設計の根拠（Astro、Fresh、Sol/Luna、Vite+、そして serializer の Lean モデルから何を学んだか）は [docs/design.md](docs/design.md) にある。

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
kamski dev     # dev サーバ（SSG と同じ描画経路でリクエストごとに描画。island の編集は HMR、他は再読み込み）
kamski start   # ランタイム（dist を静的優先で配信し、prerender = false と全メソッドの api を実行。127.0.0.1:8080）
```

設定が必要なら `kamski.config.ts` に置く（`defineConfig({ title, lang, routesDir, islandsDir, outDir, publicDir })`）。動的ルートは `getStaticPaths` を使う。レイアウトは `routes/_layout.tsx`、API はアプリ直下の `endpoints/` にバックエンドの宣言（`endpoint(...)` の default export）で置き、宣言から型付きクライアントが `.kamski/client.ts` に生成される。ページの head には `title` と `meta` の export で関与する。Markdown ページは `routes/` に `.md` を置く（frontmatter が `title` / `meta` と、layout へ渡すデータを持つ）。`routes/_middleware.ts` はランタイムでのみ適用され（短絡と headers の書き換え）、ページへは値を渡さない。layout への名前付きスロットはページ側の `<Slot name="...">` で提供し、ルートの型（`RoutePath` / `RouteParams`）は `.kamski/types.d.ts` に生成される。完全なアプリは `examples/basic`、その他の形は `packages/frontend/test/fixtures` を参照。

## リポジトリ構成

- `packages/frontend` — フロントエンド側（`@kamski-js/frontend`。serializer、island、SSG ビルド、CLI）、テスト（カバレッジ100%ゲート）、ベンチマーク
- `packages/backend` — バックエンド側（`@kamski-js/backend`、private。宣言スタイルのエンドポイント、自前バリデータ、静的ディスパッチ表）。設計は `docs/backend-design.md`
- `examples/basic` — CLI 経由でエンドツーエンドにビルドできる小さなアプリ
- `site` — `docs/design.md` を正本として kamski 自身でビルドするドキュメントサイト（ドッグフーディング）
- `proofs` — serializer とバックエンドの関所の Lean 4 モデルと証明（証明の範囲は `proofs/README.md` に明記）
- `docs/design.md` — 重要な判断とその出典のすべて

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
