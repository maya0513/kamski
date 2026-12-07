# kamski バックエンド設計メモ

kamski のバックエンド側コンポーネント（`packages/backend`、パッケージ名 `@kamski-js/backend`、private で npm 未公開）の設計メモ。フロントエンド側（docs/design.md）とは部品として分かれており、そちらの内部は import しない。統合はフロントエンド側から行う：フロントのビルドが宣言を集めてディスパッチ表を組み立て、生成エントリが `kamski.server.ts` の `createCtx` を一度だけ呼んで、同じ ctx を dispatcher と全ページの `load` に渡す。

核は fetch 形 `(Request) => Promise<Response>` で、核に Node API を入れない。運搬（Node の http で実際に listen する部分）は端に寄せてある。振る舞いの詳細はテストが正本であり、ここには判断と理由を置く。

## 使い方の形

エンドポイントはコードの中で宣言する。ファイルは「1エンドポイント1ファイル」の置き場として使うだけで、配置に意味はない。

```ts
import { endpoint, v } from "@kamski-js/backend";

export default endpoint(
  {
    method: "GET",
    path: "/users/[id]",
    input: { params: v.object({ id: v.string() }) },
    output: v.object({ id: v.string(), name: v.string() }),
    auth: { requires: [currentUser] },
  },
  async (input, ctx, [user]) => {
    const found = await ctx.db.users.get(input.params.id);
    if (found === undefined) {
      return json(404, { error: "user_not_found" }); // 業務エラーは Response を直接返す
    }
    return { id: found.id, name: found.name };
  },
);
```

- `input`（params / query / body の検証）は任意、`output`（応答スキーマ）の宣言は必須。ハンドラが返した値は必ず output で実行時検査し、合わなければ 500（中身は外に出さない）。
- `auth` の宣言も必須。公開するものは `auth: "public"` を明示し、認証が要るものは requirement の列を宣言する。指定のないエンドポイントは作れない（既定で拒否）。空の `requires` も定義の瞬間に落とす（既定拒否の穴になるため）。
- 依存は2つの現れ方をする。静的な依存（DB 等）は型付き ctx（第2引数）、リクエスト毎の値（認証ユーザー等）は requirement の解決値（第3引数）。どちらもハンドラの引数に現れる。
- ハンドラが受け取る input は検証を通った値だけであり、型にはブランド（Validated）が付く。
- ミドルウェアは作らない。前処理は requirement と検証に寄せ、順序は dispatcher に固定してある。

ビルド時に置き場のディレクトリを走査して宣言を集め、静的なディスパッチ表（データ）を生成する。実行時はその表を引く薄い dispatcher が、アクセス確認 → requirement 解決 → 入力検証 → ハンドラ → 応答検証の順に処理する。

統合のために dispatcher には2つの顔がある。`dispatchRequest(routes, request, { ctx, ... })` は、宣言パスに1つも一致しなければ `null` を返して呼び出し側（フロントの統合ハンドラ）へ委ねる。ただし宣言パスに一致してメソッドだけが違う場合は、委ねずに API の 404（JSON `{ "error": "not_found" }`、405 ではない）を返す。単独で使う `createDispatcher(routes, ctx, options?)` は `null` の場合に同じ JSON 404 を返すラッパである。

本文の読み取りには上限がある。dispatcher の `maxBodyBytes`（既定 1,000,000 バイト）を超える本文は、検証以前に 413 `{ "error": "payload_too_large" }` を返す。JSON 本文は Content-Type を見ずに JSON として読む。入力方式として multipart も選べる：`input.body` に `multipart(v.object({...}))` を宣言すると `request.formData()` で読み、ファイル項目は `v.file({ maxSize?, types? })` で宣言する。ファイルは型付きの値（`FileValue`）としてハンドラへ渡り、サイズ超過・種別不一致は検証エラーになる。

エラーの形：検証失敗は 400 `{ "error": "validation_failed", "issues": [...] }`（issues の path には出所 `params` / `query` / `body` が頭に付く）。該当なしは 404、例外は 500 `{ "error": "internal_error" }`、応答検証の失敗は 500 `{ "error": "response_validation_failed" }`。型付きのエラー定義は入れない。

## 構成

- `src/validation/`：自前の検証ライブラリ `v`（このバックエンド専用で、フロントエンド側とは共有しない）。部品は string / number / boolean / literal / null / optional / array / object / union と、クエリ専用の読み替え `v.coerce.number()`（params / body に置いた宣言は定義時エラー）。クエリの繰り返しキーは、配列スキーマで宣言したキーだけ全値を集め、それ以外は最初の値を取る。宣言から検証後の型を導く（`v.Infer<typeof schema>`）。検証は例外を投げず、失敗は `{ path, code, message }` の列で返す。object の検証は宣言したキーだけを持つ新しい値を返す（応答で秘密フィールドが漏れない性質はこれに支えられている）。
- バリデータのスキーマは **Standard Schema 規格に準拠**する（決定）。各スキーマは `~standard`（`{ version: 1, vendor: "kamski", validate }` と型レベルの `types`）を持ち、`validate(value)` は成功時に `{ value }`、失敗時に `{ issues }` を同期で返す。内部の Issue 形は dispatcher の 400 応答用に維持する。準拠に必要な追加以外、スキーマの種類や機能は増やさない。
- `src/endpoints/endpoint.ts`：宣言 API（`endpoint` / `requirement` / `json` / `multipart`）。宣言の形は実行時にも検査し、auth の指定漏れや output の欠落は定義の瞬間に落とす。
- `src/endpoints/dispatch.ts`：静的な表と ctx から fetch 形ハンドラを作る dispatcher。表と宣言のアクセスが食い違う行は fail-closed で 403 にする。
- `src/endpoints/body.ts`：本文の読み取り（JSON / multipart、上限の検査）。
- `src/session.ts`：セッション部品。署名付き Cookie（WebCrypto の HMAC-SHA256、タイミング安全な比較、欠落・改竄・未知の id はすべて失敗に倒す）、保存のインターフェース＋メモリ実装、`createSessionManager`。読み取りは `sessionRequirement()`（無ければ 401）、CSRF は `csrfRequirement()`（セッションが無ければ 401、トークン不一致は 403 `{ "error": "csrf_failed" }`）として requirement の形で合成する。認証方式そのもの（ログインの手続き等）はアプリの仕事であり、部品はここまで。
- `src/server/hooks.ts`：観測フックの実装と型の正本。フロントエンドの統合ハンドラもこの実装を使う（依存の向きが一方向であるため、正本はバックエンドに置く）。通知専用で、戻り値で処理を変える経路はない。
- `src/build/openapi.ts`：宣言とスキーマから OpenAPI 3.1 文書を生成する（`generateOpenApi`）。スキーマは各コンストラクタが持つ内部の記述から JSON Schema へ変換し、記述を持たない手書きスキーマは明示エラーにする。
- `src/sse.ts`：SSE の土台（`formatSseEvent` / `sseResponse` / `createSseStream`）。エンドポイントが Response を直接返す経路に乗る。
- `src/build/discovery.ts`：ビルド時の表生成（発見・重複検査・アクセス宣言の検査・表モジュールの生成）。発見は宣言モジュールを import して行うため、エンドポイントファイルのトップレベルのコードはビルド時に実行される（副作用のあるトップレベル処理は置かないこと）。表の行の型は `RouteEntry`。
- `src/routing/path.ts`：宣言パスの解析。ページと同じく `[...name]`（残り全部、最後のセグメントに限る）も使え、照合規則はページ側と統一した。
- `src/memory-ctx.ts`：ctx のメモリ上のスタブ実装（仮実装）。公開面（index）には含めない内部モジュール。
- `src/server/node.ts`：Node で listen するための最小のアダプタ。Node ↔ fetch の変換（`toFetchRequest` / `sendFetchResponse`）の正本はここであり、フロントエンドのアダプタも `./node` サブパス経由で同じ実装を使う。統合アプリの配信はフロント側の Node アダプタ1つが担い、こちらの `listen` は backend 単独の利用のためのもの。応答本体はストリームのまま書くが、最初のチャンクを読むまではヘッダを送らない（本体が即座に失敗した場合に 500 にできる契約を保つため）。
- `examples/basic/`：動作する例（health / echo / ユーザー作成・取得）。`demo-auth.ts` の requirement は枠のデモであり、本物の認証ではない。

## 品質

本体と同じ基準を課している：`vp check` クリーン、全テスト合格、カバレッジ100%（文・分岐・関数・行）。変異テスト（mutator）は常時ゲートには入れず、利用者の指示があったときにだけ実施する。

lint の逸脱は本体と共通の方針（docs/design.md の「lint」）に従い、バックエンド固有の override の理由は次の通り：

- 型アサーションの解禁は、形が契約で固定された境界だけに限る：`src/endpoints/endpoint.ts`（検証を通した input の組み立てが契約であり、表明は endpoint() の中に限る）、`src/validation/composite.ts`（実行時の検査が型の根拠であり、表明は推論の接続点に限る。あわせて `v` が const と型名前空間を同名で持つための宣言マージの解禁）、`src/build/discovery.ts`、`src/routing/route-table.ts`、`src/server/node.ts`（Node:http の境界の値）、`src/endpoints/dispatch.ts` と `src/routing/match.ts`（長さを確認済みのセグメントの添字アクセス）。
- `src/build/openapi.ts` の `default-case` と `typescript/consistent-return` off：スキーマ記述は閉じた union であり、switch は全 kind を尽くしているため、到達しない default は置かない。
- `src/memory-ctx.ts` と `src/session.ts` の `require-await` off：非同期の契約に対して同期データで答えるのが仕事であり、await を含まない async が正しい形。
- `no-await-in-loop` の解禁は、順序が契約である逐次処理だけ：宣言の発見（決定的な順序と失敗箇所の特定）、requirement の宣言順の解決、応答本体のストリーミング書き込み。
- `examples/basic/main.ts` の `no-console` off：起動ログはこの例のユーザーインターフェースそのもの。テスト側の解禁（確認済みの値を `as` で取り出す形、空の型になること自体の検証）は frontend 側と同じ考え方である。

カバレッジの除外は `src/index.ts`（barrel）と `src/ts-reset.d.ts`（型のみ）の2件で、いずれもカバーすべき実行時コードを含まない。

`vp run` のタスクは package.json の scripts が正本であり、`vite.config.ts` で同名タスクを定義するとタスクグラフの読み込み自体が競合で落ちる。そのため run.tasks には、scripts に無い bench だけを足す（この要点は backend の `vite.config.ts` のコメントにも置く）。

形式証明は段階1（型の規律：検証済み値へのブランド付け）と段階2（Lean 模型）で、模型と証明は `proofs/BackendProofs.lean` にある。模型と実装の対応関係：モデルの `validateF` の fuel は、TS 側の検証が有限の入力に対して必ず止まることの対応物である。モデルのオブジェクト検証が「宣言したキーだけを持つ新しい値を返す」規則は TS 側の object 部品と同じであり、「応答スキーマにないフィールドは外に出ない」性質の根拠はこの対応にある。フィールド名が重ならないこと（UniqueKeys）の仮定は、TS 側の shape が Record でありキーの重複を表現できないことに対応する。モデル化の範囲は proofs/README.md に書いてある。

## 未決定事項

- 保存先：現状はメモリ上のスタブのみ。SQLite が候補だが、ctx の中身の確定と合わせて未決定。セッション保存も当面はメモリ実装のみ（インターフェースは差し替え可能）。
- 認証方式そのもの：セッション部品は用意したが、ログイン手続きやトークン検証の方式はアプリ／ライブラリの仕事として残す。
- 応答の実行時検査を本番でも常時有効にするか：現状は常時有効。性能との兼ね合いで見直す余地がある。
- ハンドラが値を返した場合のステータスは 200 固定（201 等は Response を直接返す）。メソッド違いは 405 でなく 404。
- requirement は「拒否できる値の生成」として auth の下に置いた。一般の（拒否しない）値の生成部品が必要かどうかは今後の検討。
