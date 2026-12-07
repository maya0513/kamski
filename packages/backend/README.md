# kamski のバックエンド（packages/backend）

kamski のバックエンド側コンポーネント `@kamski-js/backend`（private、npm 未公開）。エンドポイントの宣言・検証・ディスパッチを担う部品であり、フロントエンド（`@kamski-js/frontend`）の統合ハンドラから使われるのが主経路だが、部品として単独でも使える。このパッケージは依存を持たず、フロントエンドの内部は import しない（依存の向きはフロントエンド → バックエンドの一方向）。

設計の詳細は [docs/backend-design.md](../../docs/backend-design.md)、他フレームワークとの比較は [docs/backend-comparison.md](../../docs/backend-comparison.md) にある。

## 要点

- 核は fetch 形 `(Request) => Promise<Response>` で、核に Node API を入れない。Node への運搬は `./node` サブパス（`listen` と、Node ↔ fetch の変換 `toFetchRequest` / `sendFetchResponse`）。変換の正本はこのパッケージであり、フロントエンドのアダプタもこれを使う。
- エンドポイントはコードの中で `endpoint({ method, path, input?, output, auth }, handler)` と宣言する。パスはページと同じ綴り（`[name]` と、残り全部の `[...name]`）。ファイルは1エンドポイント1ファイルの置き場で、配置に意味はない。ビルド時に宣言を集めて静的なディスパッチ表（データ）を生成し、実行時は薄い dispatcher が表を引く。宣言の発見はモジュールの import で行うため、エンドポイントファイルのトップレベルのコードはビルド時に実行される。
- 検証は自前ライブラリ `v`（Standard Schema 準拠）。入力（params / query / body）と応答の両方を実行時検証し、宣言から型を導く。クエリは、配列スキーマで宣言したキーだけ繰り返しの全値を集め、それ以外は最初の値を取る。`v.coerce.number()` は query 専用で、params / body に置くと定義時エラーになる。
- `auth` の宣言は必須で、既定は拒否。公開するエンドポイントは `auth: "public"` を明示する。空の `requires` は定義時エラー。依存は、静的な依存を型付き ctx（第2引数）、リクエスト毎の値を requirement の解決値（第3引数）として、どちらもハンドラの引数に現れる形で渡す。ミドルウェアは作らない。
- セッション（署名付き Cookie）と CSRF は requirement として合成できる部品を用意した。型付きクライアントはフロントエンド側が宣言から生成する（`.kamski/client.ts`）。
- 観測フック（`hooks`）の実装はこのパッケージが正本で、フロントエンドの統合ハンドラも同じ部品を使う。

## 破壊的変更（2026-12-07 のリファクタリング）

- v0 の ctx スタブ（`BackendCtx` / `User` / `UsersStore` / `CreateUserInput` / `createMemoryCtx`）は公開面（index）から外した。`src/context.ts` に内部モジュールとして残るが、利用者向けの API ではない。
- 表の行の型は `RouteEntry` に一本化し、`RouteSpec` は廃止した（`route()` は `RouteEntry` を受ける）。

## 動かし方

```sh
pnpm install   # リポジトリルートで
cd packages/backend
pnpm exec vp check            # フォーマット + lint + 型
pnpm exec vp test --coverage  # 全テスト（カバレッジ100%ゲート）
PORT=18080 node examples/basic/main.ts   # 例の起動（health / echo / ユーザー作成・取得）
```
