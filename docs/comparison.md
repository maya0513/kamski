# Astro / Fresh / mizchi/sol / kamski 比較表

2026-11-28 時点の現状での比較。4つとも Web フレームワークだが、土台と射程が違う。kamski との関係で言うと、Astro は骨格の、Fresh は Node／パッケージ運用の作法の、Sol は層の分離の思想の、それぞれ参照先である。なお Preact は比較対象ではなく、Fresh と kamski の双方が部品として使っている UI ライブラリとして各所に登場する。

| 観点 | Astro | Fresh | mizchi/sol | kamski |
|---|---|---|---|---|
| 分類 | Web フレームワーク | Web フレームワーク | Web フレームワーク | Web フレームワーク |
| 現在の版 | 7 系（2026-06 リリース） | 2 系（2.0 が 2025 年、Vite 統合が入り口） | 0.22 系（実験的、API 変更あり） | 0.9.0 |
| 成熟度 | 本番実績が厚い、商用サポートと巨大な統合エコシステム | Deno 公式。本番採用例もあり安定版の段階 | 実験段階。作者の個人開発 | 個人開発。実プロジェクト使用はドキュメントサイトのみ |
| 主な言語 | TypeScript（.astro 記法） | TypeScript | MoonBit（＋ TS/JSX の書き手面） | TypeScript |
| 実行基盤 | Node / 各種アダプタ | Deno | MoonBit → JS / Wasm、Mars サーバ基盤 | Node、ビルドは Vite |
| 位置づけ | コンテンツ駆動サイトが主戦場、サーバ側も可 | Deno のための SSR フルスタック、エッジ寄り | SSR-first のフルスタック | 静的優先。SSG とランタイムを分離した小さいフレームワーク |
| 描画モデル | 静的が既定、ページ単位でオンデマンド描画、server islands | SSR が主（リクエストごとに描く）。静的化は限定的 | SSR が主、SSG は姉妹パッケージ astra に分離 | 静的優先ハイブリッド。`prerender = false` のページとエンドポイントだけランタイムが担う |
| island | 中核概念。`client:*` 指示でハイドレーション時期を指定 | 中核概念。`islands/` 置き場の部品だけが JS を送る | 中核概念。Luna のモジュール単位ローダで読み込み | 中核概念。モジュール単位で読み込み、トリガは省略可（既定 load） |
| island の状態 | UI フレームワーク側に委ねる（混在可） | Preact ＋ @preact/signals | Luna の fine-grained signals、仮想DOMなし | Preact ＋ @preact/signals |
| UI フレームワーク混在 | 可（React / Vue / Svelte / Solid / Preact 等） | Preact に固定 | Luna に固定 | Preact に固定 |
| ページの書き方 | .astro（サーバ側スクリプト＋テンプレート） | TSX。ページと handler を同じファイルに書く | MoonBit、または TSX（Luna） | TSX（Preact の関数コンポーネント、同期・純粋関数） |
| ルーティング | ファイルベース | ファイルベース | ファイルベース | ファイルベース、型付きルートを生成 |
| Markdown | Content Collections / Content Layer、MDX 可、スキーマ検証 | 本体には持たない | astra 側で Markdown サイト | .md ページのみ（MDX なし、frontmatter は制限した部分集合） |
| データ取得 | コンポーネント内 fetch、Actions、DB まで公式に持つ | handler がリクエストごとに取得してページへ渡すのが基本形 | Server Actions（CSRF 対策付き）、middleware | `load` が唯一のデータ出所（サーバ側・非同期）。ページは props の純粋関数。API はバックエンドのエンドポイント宣言 |
| middleware | あり（多段・適用範囲の指定可） | あり（連鎖し、ctx.state でページへ値を渡せる） | あり | ルート直下の単一ファイルのみ。ページへ値を渡さない。入れ子は作らないと決定済み |
| ストリーミング SSR | あり | 部分描画（Partials）等の仕組みあり | あり | あり（`AsyncBoundary` とページ単位の明示オプトイン） |
| サーバアクション | あり（Actions） | フォーム処理は handler で受ける形 | あり | あり（`AsyncBoundary` とページ単位の明示オプトイン） |
| ランタイムの形 | アダプタ方式（Node / Cloudflare / Vercel / Netlify 等多数） | Deno が動く場所（Deno Deploy、Docker 等）。fetch / Web 標準寄り | Mars 上。Cloudflare Workers 向けスタータあり | fetch 形の核＋薄いアダプタ（Node、Cloudflare Workers、Bun）。celld（workerd）で互換検証済み |
| 設定 | astro.config（defineConfig） | 2 系では設定ファイルを持たず、コード（App の組み立て）と vite.config.ts に寄せる | sol.config.ts に素のオブジェクトを default export（推奨形） | kamski.config.ts（defineConfig） |
| dev / HMR | Vite ベース、dev ツールバー等が厚い | 2 系で Vite 統合、HMR あり | 独自 CLI（sol） | Vite middlewareMode ＋ prefresh。island のみの変更は HMR、構造変更はフルリロード。実ブラウザで状態保持を検証済み |
| 型と検証の特徴 | コンテンツのスキーマ検証、型付きルート等 | Deno の型検査が土台 | MoonBit の型システム自体が土台 | テストカバレッジ100%をゲート化、変異テストは mutator（mizchi 製）差分モードで指示時に実施、シリアライザ模型の形式検証 |
| エコシステム | 統合（integrations）が公式・非公式に多数、sitemap / RSS / 画像最適化等 | Deno / JSR のエコシステム、プラグイン方式 | Luna エコシステム内（luna / astra / mars） | なし（単体で完結する範囲のみ） |

## 読み取り

- **Astro と kamski** は静的優先＋island という骨格が同じで、規模が正反対にある。Astro は「コンテンツサイトに必要なものは全部入り＋UI 混在可」で広げ続けているのに対し、kamski はデータ取得を load の1つに絞り、アクションを持たないことを明示して小さいままにしている。kamski が Astro から学んだのは主にこの骨格と、ページ単位で描画方式を選ぶ考え方。
- **Fresh と kamski** は「Preact＋signals の island」「ファイルベースルーティング」「Web 標準の Request/Response」という部品の顔ぶれが近いが、描画の重心が逆である。Fresh はリクエストごとにサーバで描くのが基本で、データは handler が取得して渡す。kamski はビルド時に静的化するのが基本で、ランタイム描画は例外扱い、データ取得は load に一本化している。kamski が Fresh から学んだのは描画モデルではなく、Node／pnpm 前提のパッケージと CLI の作法のほうである。土台も違い、Fresh は Deno 専用、kamski は Node 前提で Cloudflare／celld へも出す。
- **Sol と kamski** は「SSG とランタイムを分ける」「island をモジュール単位で読む」という判断が共通する参照関係にある。決定的な違いは土台で、Sol は MoonBit の型とコンパイルを土台にフルスタック（アクション、ストリーミング、middleware の厚さ）まで行くのに対し、kamski は TypeScript のまま、バックエンドは別パッケージの宣言方式に分けて線を引いた。設定の形も意図的に違えていて、Sol 推奨の素のオブジェクトではなく defineConfig を採っている。
- 現状の kamski の立ち位置を一言で言うと、Astro の骨格を、Sol の分離の思想で切り直し、Fresh の作法で Node に載せ、検証の厚さで個性を出している段階。実績とエコシステムでは Astro に遠く及ばず、機能の広さでは Fresh や Sol にも及ばないが、それは不足というより意図した範囲である。

## 出典メモ

- Astro の版と機能は 2026 年時点の公開情報（7 系、Content Layer、server islands、Actions 等）に基づく。
- Fresh の記述は Fresh 2 系の公開情報（Vite 統合、handler の ctx 一引数化、設定ファイルを持たない構成、Deno Deploy 等）に基づく。1 系とは構成が大きく違うため、1 系の記述とは混ぜていない。
- Sol / Luna / astra の記述は mizchi の公開ドキュメント（luna.mizchi.workers.dev）と mooncakes の mizchi/sol の記述、および kamski の設計過程で確認した事実に基づく。Sol は実験的プロジェクトであり、記述は変わりやすい。
- kamski の記述は 0.9.0 時点の docs/design.md と実装に基づく。
