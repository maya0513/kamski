# ベンチマーク

実行は `node bench/<name>.bench.ts`。ランナーは mitata。

- **dispatch** — エンドポイントへの要求はすべて静的なディスパッチ表の引き当てと関所（アクセス確認 → requirement → 検証 → ハンドラ → 応答検査）を通る。統合ハンドラ経由でも単体でも同じ経路である
- **validator** — 関所の入力検証と応答検査はどちらもスキーマの `run` を通るため、その単体コストを見る
- **session** — 署名付き Cookie の検証（WebCrypto の HMAC）と、セッション／CSRF requirement を合成した dispatch の上乗せを見る
- **body** — 本文の読み取り（サイズ検査を含む JSON、multipart）の費用を見る
- **hooks** — 観測フック未登録・空・登録ありの3段で、フックの上乗せを見る
- **openapi** — ビルド時の OpenAPI 生成の費用を見る
- **sse** — SSE のイベント整形とストリームの上乗せを見る

数値は共有マシンでは実行ごとにぶれるため、桁と形で比較すること（フロント側 bench/README.md の注意と同じ）。
