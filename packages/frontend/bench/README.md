# ベンチマーク

実行は `vp run bench`（または `node bench/<name>.bench.ts`）。ランナーは [mitata](https://github.com/evanwashere/mitata)。ベンチ対象はマイクロな興味からではなく、フレームワークがリクエスト／ページごとに実際に行う処理から決めている。

- **router** — パターンマッチは動的リクエストすべての経路上にある
- **serializer** — island の props はすべてこれを2回通る（サーバでエンコード、ブラウザでデコード）
- **render** — SSR が製品そのもの。ベースラインは素の `preact-render-to-string` で、フレームワークの上乗せ分が見えるようにしている
- **runtime** — 統合ハンドラの1リクエスト（バックエンドの表引き → 静的解決 → 動的ページ描画）の各段。静的解決はメモリ上のスタブで、核の上乗せ分だけを見る
- **page-cache** — load ページの明示キャッシュの引き当てと、安全側の規則（認証ヘッダの確認）の費用を見る（第2回で追加）
- **cloudflare** — Workers アダプタの fetch 1リクエスト（ハンドラ構築はバインディングごとに1回）を見る（第3回で追加）

チューニングの経緯と前後の数値は `docs/performance.md` に記録している。

## 結果

2026-11-26 にローカルの開発マシン（Node 26.13.1、mitata デフォルト設定）で計測。数値は平均/イテレーション。共有マシンでは実行ごとに ±50% 程度ぶれるので、小数ではなく桁と形で比較すること。

### router（45ルート登録時）

| ケース                  | 平均    |
| ----------------------- | ------- |
| matchPattern 静的       | 476 ns  |
| matchPattern パラメータ | 1.34 µs |
| matchPattern rest       | 1.95 µs |
| router.match 静的       | 1.98 µs |
| router.match パラメータ | 2.32 µs |
| router.match ミス       | 1.28 µs |

`router.match` は `createRouter` の時点でパターンを一度だけパースする。この変更前は呼び出しごとに全パターンを再パースしており、同じ表で 30.15 µs（静的）、23.68 µs（パラメータ）だった。ベンチがこの修正で元を取った形になる。

### serializer

ペイロード：Date、RegExp、Set、Map、bigint を含み、1つのオブジェクトを共有参照する要素50件のオブジェクト。

| ケース                                         | 平均     |
| ---------------------------------------------- | -------- |
| serialize                                      | 41.8 µs  |
| deserialize                                    | 81.4 µs  |
| round-trip                                     | 121.9 µs |
| JSON.stringify、素のペイロード（ベースライン） | 2.24 µs  |
| JSON.parse、素のペイロード（ベースライン）     | 4.94 µs  |

ベースラインは*同じペイロードではない*。素の JSON では rich なペイロードを表現できない。ベースラインの役割は下限を示すことで、タグ付きエンコーディング＋循環・共有参照対応のコストは、この規模のペイロードで素の JSON のおよそ20〜50倍になる。これが Fresh 流の「直列化可能な props」契約の価格である。

### render

| ケース                                    | 平均     |
| ----------------------------------------- | -------- |
| renderToString 素のページ（ベースライン） | 7.78 µs  |
| renderPage 素のページ（island なし）      | 8.07 µs  |
| renderPage island 3つ                     | 15.56 µs |
| renderDocument island 3つ＋loader         | 16.43 µs |

island の収集は素の SSR に island 1つあたり約2.5 µs を上乗せする（context の走査＋props の直列化）。island のないページのコストは renderToString 単体とほぼ同じ。
