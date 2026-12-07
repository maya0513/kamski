# kamski バックエンド設計メモ

kamski のバックエンド側コンポーネント（`packages/backend`、パッケージ名 `@kamski-js/backend`、private で npm 未公開）の設計メモ。フロントエンド側の設計メモ（docs/design.md）と並ぶ文書として置く。フロントエンド側（`packages/frontend`、`@kamski-js/frontend`）とは部品として分かれており、そちらの内部は import しない。統合はフロントエンド側から行う：フロントのビルドが宣言を集めてディスパッチ表を組み立て、生成エントリが `kamski.server.ts` の `createCtx` を一度だけ呼んで、同じ ctx を dispatcher と全ページの `load` に渡す。実行時はフロントの統合ハンドラが、ディスパッチ表に一致する要求をエンドポイントへ渡し、一致しなければページ側へ進める。詳細は docs/design.md の「エンドポイント（バックエンド宣言との統合）」。

核は fetch 形 `(Request) => Promise<Response>` で、核に Node API を入れない。運搬（Node の http で実際に listen する部分）は端に寄せてある。

## 使い方の形

エンドポイントはコードの中で宣言する。ファイルは「1エンドポイント1ファイル」の置き場として使うだけで、配置（ディレクトリやファイル名）に意味はない。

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
- `auth` の宣言も必須。公開するものは `auth: "public"` を明示し、認証が要るものは requirement の列を宣言する。指定のないエンドポイントは作れない（既定で拒否）。
- 依存は2つの現れ方をする。静的な依存（DB 等）は型付き ctx（第2引数）、リクエスト毎の値（認証ユーザー等）は requirement の解決値（第3引数）。どちらもハンドラの引数に現れる。
- ハンドラが受け取る input は検証を通った値だけであり、型にはブランド（Validated）が付く。未検証の値をハンドラへ渡す経路は API の形として存在しない。
- ミドルウェアは作らない。前処理は requirement と検証に寄せ、順序は dispatcher に固定してある。

ビルド時に置き場のディレクトリを走査して宣言を集め、静的なディスパッチ表（データ）を生成する。実行時はその表を引く薄い dispatcher が、アクセス確認 → requirement 解決 → 入力検証 → ハンドラ → 応答検証の順に処理する。表がデータであることは、将来インフラ側のルーティング設定へ変換する余地を残すためでもある（変換自体はまだ行っていない）。

統合のために dispatcher には2つの顔がある。`dispatchRequest(routes, request, { ctx, ... })` は、宣言パスに1つも一致しなければ `null` を返して呼び出し側（フロントの統合ハンドラ）へ処理を委ねる。ただし宣言パスに一致してメソッドだけが違う場合は、委ねずに API の 404（JSON `{ "error": "not_found" }`、405 ではない）を返す。単独で使う `createDispatcher(routes, ctx, options?)` は `null` の場合に同じ JSON 404 を返すラッパである。発見した宣言から表の行を作る `createRouteEntries` も build 側の部品として公開しており、フロントの生成エントリがこれを使う。

本文の読み取りには上限がある。dispatcher の `maxBodyBytes`（既定 1,000,000 バイト、オプションで変更可）を超える本文は、検証以前に 413 `{ "error": "payload_too_large" }` を返す（Content-Length があれば先に落とし、JSON は読み取り後にも数える。検査の位置は本文読み取りの段の中であり、関所の順序は変わらない）。JSON 本文は Content-Type を見ずに JSON として読む（宣言された body は JSON 前提である）。multipart の実量検査は formData の解析後に行う（解析した項目について、文字列のバイト数とファイルサイズの合計を数える。解析そのものは上限検査より先に走る）。入力方式として multipart も選べる：`input.body` に `multipart(v.object({...}))` を宣言すると `request.formData()` で読み、ファイル項目は `v.file({ maxSize?, types? })` で宣言する。ファイルは型付きの値（`name` / `type` / `size` / `arrayBuffer()` / `text()` を持つ `FileValue`、Web の File の構造的部分集合）としてハンドラへ渡り、サイズ超過・種別不一致は検証エラー（`file_too_large` / `invalid_file_type`）になる。フォームデータ自体が読めない場合は `invalid_form_data` の検証エラーである。

## 構成

- `src/validation/schema.ts` / `src/validation/composite.ts`：自前の検証ライブラリ `v`（このバックエンド専用で、フロントエンド側とは共有しない）。部品は string / number / boolean / literal / null / optional / array / object / union と、クエリ専用の読み替え `v.coerce.number()`（params / body に置いた宣言は定義時エラーになる。coerce は文字列で届く入力の読み替えであり、届き方が文字列に限られる query だけが対象である）。クエリの繰り返しキーは、配列スキーマで宣言したキーだけ全値を集め、それ以外は最初の値を取る。宣言から検証後の型を導く（`v.Infer<typeof schema>`）ので、型は1回だけ書く。検証は例外を投げず、失敗は `{ path, code, message }` の列で返す。object の検証は宣言したキーだけを持つ新しい値を返す（宣言にないキーは落ちる。応答で秘密フィールドが漏れない性質はこれに支えられている）。
- バリデータは自前実装のまま、生成するスキーマは **Standard Schema 規格に準拠**させる（決定）。各スキーマは `~standard` プロパティを持ち、`{ version: 1, vendor: "kamski", validate }` を備える。`validate(value)` は成功時に `{ value }`、失敗時に `{ issues }` を返し（同期）、issues は Standard Schema の形 `{ message, path? }`（path はキー列）へ対応づける。内部の Issue 形（`{ path, code, message }`、出所 prefix 付き）は dispatcher の 400 応答用に維持し、`~standard.validate` は prefix なしの素の検証として振る舞う。型レベルでは `~standard.types`（input / output）も付け、`v.Infer` と矛盾しない（入力と出力が違うのは `v.coerce.number()` だけで、input は string、output は number）。準拠に必要な追加以外、スキーマの種類や機能は増やさない。
- `src/endpoints/endpoint.ts`：宣言 API（`endpoint` / `requirement` / `json` / `multipart`）。宣言の形は実行時にも検査し、auth の指定漏れや output の欠落は定義の瞬間に落とす。空の `requires`（認証が必要と宣言しながら何も要求しない）も定義の瞬間に落とす（既定拒否の穴になるため）。
- `src/endpoints/dispatch.ts`：静的な表と ctx から fetch 形ハンドラを作る dispatcher。表と宣言のアクセスが食い違う行は fail-closed で 403 にする。統合用に `dispatchRequest`（一致しなければ `null`）も export する。
- `src/endpoints/body.ts`：本文の読み取り（JSON / multipart、上限の検査）。dispatcher から切り出してある。
- `src/session.ts`：セッション部品。署名付き Cookie（WebCrypto の HMAC-SHA256、検証はタイミング安全な比較で、欠落・改竄・未知の id はすべて失敗に倒す）と、保存のインターフェース＋メモリ実装（`createMemorySessionStore`）、`createSessionManager`（発行・読み取り・更新・破棄と Cookie の直列化）。セッション読み取りは `sessionRequirement()`（無ければ 401）、CSRF は `csrfRequirement()`（セッションが無ければ 401、トークンが `x-csrf-token` ヘッダに無ければ・合わなければ 403 `{ "error": "csrf_failed" }`）として requirement の形で合成する。CSRF トークンは `issueCsrfToken(sessionId)` がセッション id への署名として発行する。どちらも requirement であり、関所の順序は通常の requirement と同じである。認証方式そのもの（ログインの手続き等）はアプリの仕事であり、部品はここまで。
- `src/server/hooks.ts`：観測フックの実装と型の正本（dispatcher の `hooks` オプション）。フロントエンドの統合ハンドラもこの実装を使う（依存の向きがフロントエンド → バックエンドの一方向であるため、正本はバックエンドに置く）。通知専用で、戻り値で処理を変える経路はない。
- `src/build/openapi.ts`：宣言とスキーマから OpenAPI 3.1 文書を生成する（`generateOpenApi`）。スキーマは各コンストラクタが持つ内部の記述（`description`）から JSON Schema へ変換する。記述を持たない手書きスキーマは黙って落とさず明示エラーにする。`v.coerce.number()` はワイヤ形式（文字列）として、ファイルは `multipart/form-data` の binary として表す。応答は 200（output）と 400（検証エラーの固定形）を出す。
- `src/sse.ts`：SSE の土台。`formatSseEvent`（イベントの整形）、`sseResponse`（非同期列から `text/event-stream` の Response を作る）、`createSseStream`（手動送信用）。エンドポイントが Response を直接返す経路に乗り、アダプタは本体をストリーミングのまま流す（後述）。
- `src/build/discovery.ts`：ビルド時の表生成（発見・重複検査・アクセス宣言の検査・表モジュールの生成）。発見は宣言モジュールを import して行うため、エンドポイントファイルのトップレベルのコードはビルド時に実行される（副作用のあるトップレベル処理は置かないこと）。表の行の型は `RouteEntry` で、`route()` は `RouteEntry` を受ける。
- `src/routing/path.ts`：宣言パス（`/users/[id]`）のセグメントへの解析。ページと同じく残り全部の `[...name]` も使える（最後のセグメントに限る。照合規則もページ側と統一した）。
- `src/memory-ctx.ts`：ctx のメモリ上のスタブ実装（仮実装）。公開面（index）には含めず、内部モジュールとしてだけ使う（`BackendCtx` / `User` / `UsersStore` / `createMemoryCtx` 等は利用者向け API ではない）。
- `src/server/node.ts`：Node で listen するための最小のアダプタ。Node ↔ fetch の変換（`toFetchRequest` / `sendFetchResponse`）の正本はここであり、フロントエンドのアダプタも `./node` サブパス経由で同じ実装を使う（依存の向きがフロントエンド → バックエンドの一方向であるため、共通化はその向きに沿わせてある）。統合アプリの配信はフロント側の Node アダプタ1つが担い（サーバは2つ立てない）、こちらの `listen` は backend 単独の例・利用のためのものとして残る。応答本体は全読み込みせずストリームのまま書く。ただし最初のチャンクを読むまではヘッダを送らない：本体が即座に失敗した場合は、呼び出し側が 500（プレーン）にできる契約を保つためである（フロント側のアダプタも同じ規則）。
- `examples/basic/`：動作する例（health / echo / ユーザー作成・取得）。`main.ts` が表生成→起動までを行う。`demo-auth.ts` の requirement は枠のデモであり、本物の認証ではない（ヘッダの有無で通すだけ）。

エラーの形：検証失敗は 400 `{ "error": "validation_failed", "issues": [...] }`（issues の path には出所 `params` / `query` / `body` が頭に付く）。該当なしは 404、例外は 500 `{ "error": "internal_error" }`、応答検証の失敗は 500 `{ "error": "response_validation_failed" }`。型付きのエラー定義は入れない。

## 品質

本体と同じ基準を課している：`vp check` クリーン、全テスト合格、カバレッジ100%（文・分岐・関数・行）。変異テスト（mutator）は常時ゲートには入れず、利用者の指示があったときにだけ実施する（テスト100%と形式検証は常時必須）。

lint の逸脱は本体と共通の方針（docs/design.md の「lint」）に従い、バックエンド固有の override は次の理由による：

- `src/endpoints/endpoint.ts` の `typescript/no-unsafe-type-assertion` off：型の消去の境界。dispatcher が検証を通した input を組み立てることが契約であり、表明（unknown から InputOf<S> への変換）は endpoint() の中に限る。
- `src/validation/composite.ts` の `typescript/no-unsafe-type-assertion` off：合成の境界。実行時の検査が型の根拠であり、表明は推論の接続点（object の結果と union の一致値）に限る。あわせて `no-redeclare` と `typescript/no-namespace` off：v は const と型名前空間を同名で持ち v.Infer を提供する（名前空間は型だけに使い、実行時の値を持たない）。
- `src/build/openapi.ts` の `default-case` と `typescript/consistent-return` off：SchemaDescription は閉じた union であり、switch は全 kind を型検査の保証のもとで尽くしているため、到達しない default は置かず、関数の終わりにも到達しない。
- `src/memory-ctx.ts` と `src/session.ts` の `require-await` off：メモリ上のスタブは、非同期の契約に対して同期データで答えるのが仕事であり、await を含まない async がこのファイルでは正しい形。
- 形が契約で固定された境界での型アサーションの解禁：`src/build/discovery.ts`（ファイル名の形は分割と照合で保証した後に読む）、`src/routing/route-table.ts`（表のデータと宣言の対応は、同じ discovered から組み立てることで保証される）、`src/server/node.ts`（Node:http の境界では method / url / address は Node が必ず設定する値）、`src/endpoints/dispatch.ts` と `src/routing/match.ts`（長さを確認済みのパスセグメントの添字アクセスが境界に要る）。
- `no-await-in-loop` の解禁は、順序が契約である逐次処理だけ：発見は決定的な順序と失敗したファイルの特定のために逐次 import し、requirement は宣言した順に逐次解決し（並行化はしない）、応答本体のストリーミング書き込みはチャンクの順序が契約であるため逐次に行う。
- `examples/basic/main.ts` の `no-console` off：起動ログはこの例のユーザーインターフェースそのもの。
- テスト側の解禁：`test/openapi.test.ts` と `test/node.test.ts` の `typescript/non-nullable-type-assertion-style` off（存在を確認済みのパスや、ハンドラが用意したストリームを as で取り出す形が素直であり、「!」への書き換えは行わない）、`test/endpoint.test.ts` の `typescript/no-generated-empty-object-type` off（宣言のないエンドポイントの呼び出し入力が空の型になること自体を検証する）。

カバレッジの除外は `src/index.ts`（再 export だけの barrel）と `src/ts-reset.d.ts`（型のみ）の2件で、いずれもカバーすべき実行時コードを含まない。

`vp run` のタスクは package.json の scripts が正本であり、`vite.config.ts` で同名タスクを定義するとタスクグラフの読み込み自体が競合で落ちる。そのため `vite.config.ts` の run.tasks には、scripts に無い bench だけを足す。形式証明は段階1（型の規律：検証済み値へのブランド付け）と段階2（Lean 模型）で、模型と証明は `proofs/BackendProofs.lean` にある（検証を通った値はスキーマに適合すること＝関所の健全性と、ディスパッチの関所の契約を証明している。モデル化の範囲は proofs/README.md に正直に書いてある）。

模型と実装の対応関係：モデルの `validateF` の fuel は、TS 側の検証が有限の入力に対して必ず止まることの、モデル側の対応物である。モデルのオブジェクト検証が「宣言したキーだけを持つ新しい値を返す」規則は TS 側の object 部品と同じであり、「応答スキーマにないフィールドは外に出ない」性質の根拠はこの対応にある。オブジェクトのキーの lookup は最初の一致を取るものとして抽象化している（TS のオブジェクトにはキーの重複が存在しないため）。フィールド名が重ならないこと（UniqueKeys）の仮定は、TS 側の shape が Record でありキーの重複を表現できないことに対応する。

## 未決定事項

- 保存先：現状はメモリ上のスタブのみ。SQLite が候補だが、ctx の中身の確定と合わせて未決定。セッション保存も当面はメモリ実装のみ（インターフェースは差し替え可能にしてある）。
- 認証方式そのもの：セッション部品（署名付き Cookie・保存・requirement・CSRF）は用意したが、ログイン手続きやトークン検証の方式はアプリ／ライブラリの仕事として残す。
- 応答の実行時検査を本番でも常時有効にするか：現状は常時有効。性能との兼ね合いで見直す余地がある。
- ハンドラが値を返した場合のステータスは 200 固定（201 等を返したい場合は Response を直接返す）。メソッド違いは 405 でなく 404。
- 型付きクライアント：フロント側で生成する形で実装した（宣言から `.kamski/client.ts` を生成。詳細は docs/design.md）。backend 側の変更は、宣言に型の幻（`__types`）を持たせ、スキーマの入力型（`_input`）を公開したことだけであり、境界は HTTP のままである。
- requirement は「拒否できる値の生成」として auth の下に置いた。一般の（拒否しない）値の生成部品が必要かどうかは今後の検討。
