# ベンチマーク

実行は `vp run bench`（または `node bench/<name>.bench.ts`）。ランナーは [mitata](https://github.com/evanwashere/mitata)。ベンチ対象はマイクロな興味からではなく、フレームワークがリクエスト／ページごとに実際に行う処理から決めている。

- **router** — パターンマッチは動的リクエストすべての経路上にある
- **serializer** — island の props はすべてこれを2回通る（サーバでエンコード、ブラウザでデコード）
- **render** — SSR が製品そのもの。ベースラインは素の `preact-render-to-string` で、フレームワークの上乗せ分が見えるようにしている
- **runtime** — 統合ハンドラの1リクエスト（バックエンドの表引き → 静的解決 → 動的ページ描画）の各段。静的解決はメモリ上のスタブで、核の上乗せ分だけを見る
- **page-cache** — load ページの明示キャッシュの引き当てと、安全側の規則（認証ヘッダの確認）の費用を見る
- **cloudflare** — Workers アダプタの fetch 1リクエスト（ハンドラ構築はバインディングごとに1回）を見る

現在の性能特性と計測方法は `docs/performance.md` にある。

## 結果

現在の数値は `docs/performance.md` に集約している。共有マシンでは実行ごとに ±50% 程度ぶれるので、小数ではなく桁と形で比較すること。

`router.match` は `createRouter` の時点でパターンを一度だけパースするため、呼び出しごとの再パースは発生しない。
