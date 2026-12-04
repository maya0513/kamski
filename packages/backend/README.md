# kamski のバックエンド（packages/backend）

kamski のバックエンド側コンポーネント `@kamski-js/backend`（private、npm 未公開）。フロントエンド側（`packages/frontend`、`@kamski-js/frontend`）とは部品として分かれており、そちらの内部は import しない。接続はまだ行っていない。

設計の詳細は [docs/backend-design.md](../../docs/backend-design.md)、他フレームワークとの比較は [docs/backend-comparison.md](../../docs/backend-comparison.md) にある。

## 要点

- 核は fetch 形 `(Request) => Promise<Response>` で、核に Node API を入れない。運搬（Node の http で listen する部分）は端のアダプタ（`src/node.ts`）に寄せてある。
- エンドポイントはコードの中で `endpoint({ method, path, input?, output, auth }, handler)` と宣言する。ファイルは1エンドポイント1ファイルの置き場で、配置に意味はない。ビルド時に宣言を集めて静的なディスパッチ表（データ）を生成し、実行時は薄い dispatcher が表を引く。
- 検証は自前ライブラリ `v`（このバックエンド専用で、フロントエンド側とは共有しない）。入力（params / query / body）と応答の両方を実行時検証し、宣言から型を導く。未検証の値をハンドラへ渡す経路は API の形として存在しない。
- `auth` の宣言は必須で、既定は拒否。公開するエンドポイントは `auth: "public"` を明示する。依存は、静的な依存を型付き ctx（第2引数）、リクエスト毎の値を requirement の解決値（第3引数）として、どちらもハンドラの引数に現れる形で渡す。ミドルウェアは作らない。
- 保存先は v0 ではメモリ上のスタブのみ。トークン検証・セッションの方式と、型付きクライアント（RPC）は未決定で、v0 の範囲外。

## 動かし方

```sh
pnpm install   # リポジトリルートで
cd packages/backend
pnpm exec vp check            # フォーマット + lint + 型
pnpm exec vp test --coverage  # 全テスト（カバレッジ100%ゲート）
PORT=18080 node examples/basic/main.ts   # 例の起動（health / echo / ユーザー作成・取得）
```
