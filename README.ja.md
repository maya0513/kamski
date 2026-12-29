# kamski

[English](README.md) | 日本語

kamski は、宣言で組み立てるフルスタック Web フレームワークです。ページは描画方法と遷移方法を宣言し、API は入力・出力・認証を宣言します。フロントエンドとバックエンドは一つのアプリとして連携し、それぞれ単独でも使えます。

kamski は開発中の pre-1.0 ソフトウェアです。

## 特徴

- **ページ** — Preact による JSX ページを、ビルド時、サーバーでのリクエストごと、ブラウザのいずれかで描画します。JavaScript はアイランドとブラウザ描画ページにだけ送られます。
- **遷移** — 通常のドキュメント遷移、HTML の差し替え遷移、SPA 遷移をページごとに宣言します。
- **エンドポイント** — 検証される入力と出力、明示的な認証、生成される型付きクライアントとフォーム、OpenAPI 生成を備えたバックエンド API を宣言します。
- **コンテンツ** — 型付き参照を持つ Markdown とデータのコレクション、画像最適化、サイトマップと RSS の生成、国際化に対応します。
- **サーバー機能** — セッション、CSRF 対策、パスワード再設定と変更、メール outbox、レート制限、ページキャッシュ、ストリーミング描画、型付き SSE、WebSocket、バックグラウンドジョブ、ファイルストレージ、ログやメトリクスのためのフックを用意します。
- **デプロイ** — Node.js ランタイムと、生成される Cloudflare Workers 向け出力に対応します。ストアにはメモリ、SQLite、D1、Workers KV を使えます。

## ページ

各ページは JSX コンポーネントです。ページ宣言で描画モードとデータ取得方法を宣言します。

```tsx
// routes/index.tsx
import { definePage, type PageProps } from "@kamski-js/frontend";

export const page = definePage({
  render: "server",
  load: async () => ({ message: "Hello from kamski" }),
});

export default function Home(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{props.message}</h1>
    </main>
  );
}
```

角括弧のルートセグメントは、 `routes/articles/[slug].tsx` のようにパスセグメントを1つ束縛します。rest セグメントは残りのセグメントを配列として束縛します。深さに上限のない階層に対する `routes/browse/[...path].tsx` がその例です。`load` は `params.path` を `string[]` として受け取り、残りのセグメントが無い場合は空配列になります。各要素はデコード済みのセグメント1つなので、エンコードされたスラッシュを含むセグメントは1要素のままです（`["a/b"]` は `["a", "b"]` と区別されます）。静的ページは `getStaticPaths` で具体的な階層レベルを同じ配列として列挙します。列挙する要素は安全な単一セグメントなので、静的ページは `/` を含む要素を宣言できませんが、実行時のルートは受け取ることができます。ページキャッシュのタグテンプレートでは、`{path}` のような rest プレースホルダはセグメントを `/` で連結した文字列に展開されます。

ページのインタラクティブな部分は、アイランドアーキテクチャのアイランドとして切り出します。各アイランドはハイドレーションのタイミングを宣言します。

```tsx
// islands/Counter.tsx
import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function Counter(props: { initial: number }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
```

mutation には JavaScript が必要です。生成フォームとアイランドは、生成クライアントを使ってブラウザからエンドポイントを呼び、JavaScript 無効時のフォーム送信へのフォールバックはありません。JavaScript が無効でも、静的ページとサーバー描画ページは読め、通常のリンク遷移もできますが、サインイン、生成フォームの送信、その他の状態を変更する操作は実行されません。生成フォームの属性は `<form {...formControls.attrs} ref={formRef}>` のように form 要素へ spread してください。path params のあるエンドポイントでは `attrs(params)` を使います。hydration 前や JavaScript 無効時の送信は、フィールド値を URL に載せる代わりにエンドポイントへ POST され、JSON エンドポイントはそのフォーム送信へ `415` を返して mutation は実行されません。JavaScript 無しで mutation を受け付けなければならないアプリは、その経路を生成フォームとアイランドの仕組みの外で自ら宣言します。

## エンドポイント

各 API エンドポイントは、メソッド、パス、入力、出力、認証を宣言します。型付きクライアントも同じ宣言から生成されます。エンドポイントは、エンドポイントディレクトリ（既定は `endpoints`）の `.ts` モジュールを走査して発見されます。それ以外の場所にある宣言は、そこにあるモジュールから import して再 export してください。発見が届かない宣言は、黙って未登録になるのではなく build エラーになります。

```ts
// endpoints/echo.ts
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ message: v.string() }) },
    method: "POST",
    output: v.object({ message: v.string() }),
    path: "/api/echo",
  },
  async (input) => ({ message: input.body.message }),
);
```

エンドポイントのパスも同じ方法で params を束縛します。単一セグメントは文字列らしいスキーマで、rest セグメントはセグメントスキーマの配列で宣言します。`path: "/files/[...path]"` は `input: { params: v.object({ path: v.array(v.string()) }) }` と宣言し、ハンドラは `input.params.path` を `string[]` として受け取り、生成クライアントは `params: { path: ["a", "b"] }` を受け取って各要素をパーセントエンコードし、空配列ではセグメントを省略します。生成される OpenAPI ドキュメントはパスを `/files/{path}` と書き、`x-kamski-rest` で印付けた配列パラメータを置きます。

エンドポイントは `GET`、`HEAD`、`OPTIONS`、`POST`、`PUT`、`PATCH`、`DELETE` のいずれかを宣言します。本文なしで応答するエンドポイントは、スキーマの代わりに `output: noContent()` を宣言します。ハンドラは何も返さないか、宣言済みヘッダを運ぶ場合は `withResponse(undefined, { headers })` を返し、応答は本文も content type も無い `204` になります。`HEAD` エンドポイントも `noContent()` を宣言して `200` で応答します。`HEAD` への本文出力とステータス `205` は宣言エラーです。楽観的同時実行制御はアプリ側のコードとして残ります。version フィールドの所有者はアプリで、本文と、`responseHeaders` で宣言して `withResponse` で渡す `etag` 応答ヘッダの両方で返し、`if-match` を任意の `input.headers` フィールドとして宣言することで、タグが無い場合は `428`、古い場合は `412` を、現在の `etag` を運ぶ宣言済みエラー応答としてハンドラ自身が返します。フレームワークには宣言すべき version カラムや前提条件の原始機能はありません。生成クライアントは宣言済みヘッダを呼び出しと一緒に送り、`{ body, headers }` を返します。`headers` には宣言済み応答ヘッダだけが小文字の名前で入り、`required: true` のヘッダは `string`、それ以外は `string | undefined` と型付けされるので、クライアント側のコードは `headers.etag` をそのまま次の `If-Match` に渡せます。`204` の削除は、同じ `etag` の隣に `body: undefined` で応答します。宣言済みエラーは宣言済みヘッダを投げられる `DeclaredApiError` に運ぶので、`412` は現在のタグを `error.headers.etag` として返します。エンドポイント間で共有するヘッダ宣言は `as const` でリテラル型を保ちます。`required: true` がクライアント側のヘッダを `string` に絞れるのはそのためです。応答ヘッダは `subscribe()` や `socket()` では読めません。SSE や socket のエンドポイントが回線用に宣言することはできますが、それらのクライアント呼び出しが公開するのはイベントとメッセージだけです。

`v.email()` はメールアドレスの検証だけを行います。trim、小文字化、国際化ドメインの変換は行わず、値はそのまま通るので、正規化はアプリ側の明示的な手順として残ります。形式は生成される OpenAPI ドキュメントに `format: "email"` として、生成されるフォームフィールド binding に `type: "email"` として届くので、`<input type={fields.email.type}>` と書けます。パスワードリセット要求のように、形式不正のアドレスと存在しないアカウントへ同一の応答を返すべき場所では、代わりに上限付き文字列を宣言し、ハンドラから一様に応答してください。`v.email()` では検証エラーで両者が区別できてしまいます。

`v.date()` は `YYYY-MM-DD` 形式の日付を、うるう年の規則を含めて暦の妥当性まで検証します。形式だけ合っていて実在しない `2027-02-29` のような日付は拒否され、`YYYY` 形式が暦の年として名指ししない年 `0000` も拒否されます。値は文字列のまま通ります。最小・最大の日付は宣言しません。範囲は、それを知るアプリ側のスキーマやハンドラーの担当です。形式は生成される OpenAPI ドキュメントに `format: "date"` として、生成されるフォームフィールド binding に `type: "date"` として届くので、`<input type={fields.date.type}>` と書けます。

## レート制限

エンドポイントは独立したレート制限を `rateLimits` 配列で宣言します。たとえばログインエンドポイントにアカウント単位とクライアント IP 単位の制限を並べられます。

```ts
rateLimits: [
  { limit: 5, store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  {
    key: "ip",
    limit: 20,
    onMissingIp: "reject",
    store: (ctx) => ctx.rateLimitStore,
    windowSeconds: 900,
  },
],
```

宣言された制限は毎リクエストすべて判定されます。`requests` を数える制限は、別の制限がリクエストを拒否した場合でも消費されます。`failures` を数える制限は、ハンドラが宣言済みエラーを返した場合にだけ失敗を記録し、ゲート自体の拒否では記録しません。`resetOnSuccess` は宣言した制限だけをクリアします。拒否されたリクエストは `429` を返し、`retry-after` には拒否した制限の中で最も長い待ち時間が入ります。同じキーを2回宣言すると独立した2つのバケットになります。IP キーは IPv6 アドレスを `/64` プレフィックスで集約します。

`key: "ip"` の制限は `onMissingIp` の宣言が必須です。`"reject"` はクライアント IP が不明なリクエストを `429` で拒否し、`"shared"` はそのようなリクエストを1つの共有バケットで数えます。制限をスキップする選択肢はありません。カスタムキー関数は `info.clientIp` を `string | undefined` として受け取り、不明な IP の扱いを自身で決めます。クライアント IP は transport が供給します。Node はソケットの相手から、Workers は宣言された `trustedClientIpHeader` から、カスタムアダプタは `setClientIp` の呼び出しで供給します。不明な IP を拒否するエンドポイントがあるのに `trustedClientIpHeader` が宣言されていない場合、Worker は起動を拒否するので、設定ミスは最初のリクエストではなく起動時に表面化します。それ以外の転送ヘッダは無視されます。

## エンドポイントの冪等性

注文の確定のように、1つの論理操作で2回実行されてはならないエンドポイントは `idempotency` を宣言します。宣言は方針全体を述べます。キーをどの認証プリンシパルに紐づけるか、ハンドラ実行中と完了後にクレームをどれだけ保持するか、再生用に保存する応答の上限、そしてクレームを保持するストアです。

```ts
idempotency: {
  maxStoredResponseBytes: 65_536,
  principal: (_input, _ctx, [session]) => session.data.userId,
  retainCompletedMs: 86_400_000,
  retainPendingMs: 60_000,
  store: (ctx) => ctx.idempotencyStore,
},
```

クライアントはキーを `Idempotency-Key` ヘッダで送ります。1つの論理操作に1つのキーです。生成クライアントは宣言済みエンドポイントへの `request()` 呼び出しごとに新しいキーを生成し、同じ操作の再試行でキーを再利用しなければならない場合、たとえばカートが変わらない間1つのキーを保持するチェックアウトフォームでは、呼び出し側が `idempotencyKey` を明示的に渡します。宣言済みエンドポイントはキーの無いリクエストを `400`（`idempotency_key_required`）で、不正なキーを `400`（`idempotency_key_invalid`）で拒否します。キーは可視 ASCII 1〜512 文字です。冪等性を宣言していないエンドポイントへキーを送ることも `400`（`idempotency_key_not_declared`）です。キーが、エンドポイントの宣言していない保証を暗黙に与えることはありません。`input.headers` に `idempotency-key` を自身で宣言したエンドポイントは、そのヘッダを自身で扱います。

キーはエンドポイントと、宣言が返すプリンシパルで区切られるため、2人のユーザーの同じキーは別の操作を指します。プリンシパルは例のように認証 requirement から取得します。公開エンドポイントでは入力からしか取得できず、その場合は誰も認証せずにキーを区切るだけです。キーを持つ最初のリクエストがキーをクレームしてハンドラを実行します。同じキー・同じ検証済み入力の繰り返しは、宣言済みエラー応答を含め、保存された応答を `idempotency-replayed: true` ヘッダ付きで再生し、ハンドラは再実行されません。同じキーで入力が異なる場合は `422`（`idempotency_key_reused`）、最初のリクエストがまだ実行中の繰り返しは `409`（`idempotency_in_progress`）を返します。少し待って、同じリクエストを同じキーで再試行してください。認証と入力検証はクレームより前に走るため、それらの失敗がキーを保持することはなく、レート制限による拒否は保存されないため、制限が許せば同じキーで再試行できます。この3つの応答はエンドポイントの型付きエラーの一部であり、生成される OpenAPI ドキュメントにも、必須のヘッダパラメータと `x-kamski-idempotency` 方針拡張とともに出力されます。宣言済みエラー応答でないハンドラの失敗はクレームを解放するため、再試行は再実行されます。

`retainPendingMs` は実行中のクレームが重複を止める期間を、`retainCompletedMs` は完了応答を再生する期間を（`0` は同時実行のガードだけを残します）、`maxStoredResponseBytes` は保存する応答の大きさを制限します。上限を超える応答は返されますが保存されないため、繰り返しは再実行されます。ストアは `maxEntries` でエントリ数を制限し、期限に近いものから追い出します。`createMemoryEndpointIdempotencyStore` はテストと単一プロセス用、`@kamski-js/stores/sqlite` の `createSqliteEndpointIdempotencyStore` は Node 用、`@kamski-js/stores/d1` の `createD1EndpointIdempotencyStore` は Workers 用で、通常は `defineDeferredEndpointIdempotencyStore` で環境からバインドします。再生が正直にできない場所では宣言時に弾かれます。安全なメソッド、raw・CSV・SSE・socket 出力、multipart ボディです。

保証はストアの宣言したスコープの幅ちょうどであり、exactly-once 実行ではありません。実行中の保持はリースです。ハンドラが `retainPendingMs` より長く走ると、重複がキーをクレームして並行実行できるため、実行中の保持はハンドラの実行時間より長く宣言してください。再生は、完了保持が切れたとき、エントリ上限で追い出されたとき、応答が `maxStoredResponseBytes` を超えたとき、またはハンドラ実行後に完了の記録がストアで失敗したときに早く終わります。最後の場合、応答はそのまま返され、失敗は `onError` で報告されます。クレームを記録できない場合はリクエストを `500` で拒否し、ハンドラは実行されません。エンドポイントが無防備に実行されることはありません。ハンドラが既に行った副作用が再生で巻き戻ることは決してありません。この宣言はリクエストを重複排除するもので、ハンドラ自身の書き込みには通常のトランザクション上の配慮が引き続き必要です。

## 署名付き webhook

raw ボディへの署名で認証されるプロバイダの配信は `webhook` を宣言します。ペイロードのスキーマは `input.body` に置いたまま、シームはメディアタイプ、署名ヘッダ、そしてアプリが所有する検証を宣言します。署名方式はプロバイダごとに違うためです。

```ts
{
  auth: "public",
  input: { body: v.object({ amount: v.number(), orderId: v.string() }) },
  method: "POST",
  output: v.object({ ok: v.boolean() }),
  path: "/api/webhooks/payment",
  webhook: {
    contentType: "application/json",
    signatureHeader: "x-payment-signature",
    verify: ({ rawBody, signature, ctx }) =>
      verifyHmac(ctx.paymentWebhookSecret, rawBody, signature),
  },
}
```

順序はフレームワークが所有します。他のボディと同じ `maxBodyBytes` 上限の中で raw バイトを読み、正確なバイト、署名ヘッダの値、ヘッダのコピー、ctx を渡して `verify` を呼び、その後にだけボディをパースして `input.body` へ検証し、ハンドラを実行します。`verify` が `true` 以外を返した場合、例外を投げた場合、署名ヘッダが無いか空の場合はいずれも同じ `400`（`webhook_signature_invalid`）を返し、ハンドラは実行されません。署名が無い場合と、形式が不正な場合や一致しない場合を応答で区別しません。投げられた検証エラーは `onError` で報告されます。上限を超えるボディは検証前に `413`、宣言と異なるメディアタイプは有効な署名の後に `415` を返します。宣言できるメディアタイプは `application/json`、`+json` メディアタイプ、`application/x-www-form-urlencoded`（multipart ボディと同様に `v.coerce` と配列フィールドが使えます）、`text/plain` です。

署名が認証そのものなので、webhook エンドポイントは `auth: "public"` を宣言し、セッションや CSRF の requirement がその代わりになることはありません。その組み合わせ、安全なメソッド、multipart ボディ、ストリームや CSV の出力、署名ヘッダを `input.headers` に再宣言することは宣言時に弾かれます。`idempotency` は `webhook` と併用できません。プロバイダは `Idempotency-Key` を送らないためです。配信の重複排除はプロバイダのイベント識別子か、状態遷移そのもので行ってください。shop の例では、繰り返された決済配信が注文を既に支払済みとして見つけます。レート制限は署名検証と入力検証の後に適用されるため、制限するのはハンドラであり、検証の作業ではありません。生成される OpenAPI ドキュメントには、必須の署名ヘッダパラメータ、その `apiKey` セキュリティスキーム、宣言されたリクエストメディアタイプ、一様な `400`、`x-kamski-webhook` 拡張が出力されます。生成クライアントはエンドポイントに印を付け、呼び出しとフォーム生成を拒否します。署名の秘密はサーバ側のものだからです。


## CORS

クロスオリジンのブラウザ利用は endpoint ごとに `cors` で宣言します。宣言が名指すのは origin と応答ポリシーで、許可メソッドとリクエストヘッダは endpoint 宣言から導出し、再度宣言しません。

```ts
{
  auth: "public",
  cors: {
    exposeHeaders: ["x-request-id"],
    maxAge: 600,
    origins: ["https://partner.example"],
  },
  method: "GET",
  output: v.object({ items: v.array(productOutput) }),
  path: "/api/products",
}
```

`origins` は、直列化された `http` または `https` の origin（スキーム、ホスト、必要な場合の非デフォルトポートのみで、パスなし）の空でないリストか、ちょうど `["*"]` です。`["*"]` と `credentials: true` の組み合わせは宣言時エラーで、`allowMethods` や `allowHeaders` のような未知のフィールドも同様です。フレームワークは `Access-Control-Allow-Methods` を、同じパスのうち CORS 宣言がその origin を許可するメソッドから導出し、`Access-Control-Allow-Headers` を body の `content-type`、宣言された `input.headers`、idempotency 宣言時の `idempotency-key` ヘッダ、requirement のヘッダパラメータから導出します。`exposeHeaders` に書けるのは、endpoint が宣言した応答ヘッダ、宣言済みエラーのヘッダ、`x-request-id` のようなフレームワークのヘッダだけです。CORS セーフリスト済みの応答ヘッダは宣言不要です。`maxAge` は 0 から 86400 までの整数秒です。

preflight（`Origin` と `Access-Control-Request-Method` を持つ `OPTIONS`）には、ハンドラも requirement もレート制限も実行せず、そのパスの宣言からフレームワークが答えます。宣言された origin とメソッドで、リクエストヘッダが導出済みか CORS セーフリスト済みだけなら、導出した許可ヘッダとメソッド、宣言された credentials と `maxAge`、`Vary: Origin, Access-Control-Request-Method, Access-Control-Request-Headers` を伴う `204` を返します。それ以外（`cors` 宣言のない endpoint への preflight を含む）は CORS 許可ヘッダなしの `403`（`cors_forbidden`）です。明示的な `OPTIONS` endpoint は実際の `OPTIONS` リクエストに引き続き答えますが、preflight はフレームワークが所有するため、そこへの `cors` 宣言は拒否されます。

実際のリクエストでは、宣言された origin は endpoint を実行し、成功でもエラーでも応答に `Access-Control-Allow-Origin`（credentials なしのワイルドカードでのみ `*`、それ以外は正確な origin）、宣言時の `Access-Control-Allow-Credentials`、宣言時の `Access-Control-Expose-Headers`、`Vary: Origin` が付きます。宣言されていないクロスオリジンの `Origin` は、ハンドラ実行前に同じ `403`（`cors_forbidden`）を返します。宣言は許可リストなので、CORS が応答を隠すだけであることを理由に、リスト外のブラウザ origin に対して状態変更 endpoint を実行しません。`Origin` のないリクエストと同一オリジンのリクエストは通常どおり実行され、CORS 許可ヘッダは付きません。そのため同一オリジンの生成クライアントやアイランドはそのまま動きます。`cors` のない endpoint は実際のリクエストについて従来の挙動を保ち、CORS ヘッダは付きません。拒否されるのは preflight だけです。

危険な組み合わせは宣言時エラーです。CSRF requirement は `cors` と並べられません。生成クライアントは CSRF トークンをクロスオリジンへ送らず、CSRF チェックはクロスサイトのリクエストを拒否するため、クロスオリジンの呼び出しがすべて失敗するからです。セッション requirement を `cors` と並べる場合は、名前付き origin と `credentials: true` が必要です。そうでなければブラウザはセッション cookie を送らず、すべての呼び出しが `401` になります。セッション cookie は `SameSite=Lax` か `Strict` のみなので、credentials 付きセッション CORS が使えるのはサブドメインのような同一サイト・クロスオリジンの呼び出し元であり、この宣言が cookie 属性を変えることはありません。`webhook` や socket 出力と並ぶ `cors` も拒否されます。署名付きプロバイダ配信はブラウザリクエストではなく、WebSocket アップグレードは CORS リクエストではないからです。`Origin` はブラウザが付けるもので認証ではなく、ブラウザでないクライアントは任意の `Origin` を送れるため、`cors` は必要な場所での auth や CSRF の代替にはなりません。

生成される OpenAPI ドキュメントには、宣言と導出したメソッド・ヘッダを持つ `x-kamski-cors` 拡張、各 operation の CORS 応答ヘッダと `403`、そしてそのパスに明示的な `OPTIONS` endpoint がない場合の preflight 用 `options` operation が入ります。生成クライアントは宣言された credentials モードを持ちます。クロスオリジンの `request()` は宣言時に `credentials: "include"`、そうでなければ `"omit"` を送り、credentials 付きクロスオリジンの `subscribe()` は credentials 付きでイベントストリームを開き、同一オリジンの呼び出しはデフォルトの credentials と CSRF ヘッダを保ちます。

## セッション

セッションマネージャは読み取りのたびに走るバージョン検査を宣言できます。`version.of(data)` がセッションに保存されたバージョンを取り出し、`version.current(data, ctx)` がアプリの ctx からそのセッションの現在のバージョンを返し、任意の `version.refresh(data, ctx)` が古くなったセッションデータを再構築するか、`null` を返して失効させます。`refresh` が宣言されていない場合、古くなったセッションは次の読み取り時に遅延失効します。検査に ctx が必要なため、バージョン付きマネージャは `readSession(request, ctx)` と `requireSession(request, ctx, redirectTo)` で ctx を必須とします。バージョン宣言のないマネージャは ctx を取りません。セッション requirement は dispatch の ctx をそのまま渡すので、エンドポイントハンドラに追加の配線は要りません。パスキー登録は、生成される登録オプションが要求する `none` attestation 形式で空の attestation statement を持つものだけを受け付けます。フレームワークは attestation statement を検証しないため、`packed` など別の形式で登録された credential は、未検証のまま信頼されるのではなく弾かれます。

## ストアのスコープ

セッション、レート制限、エンドポイント冪等性、ページキャッシュ、認証状態、メール outbox、パスワード再設定、パスワード変更、オブジェクト、ジョブ重複排除の各ストア契約は、状態がどこまで共有されるかを示す `scope` 宣言を持ちます。`"process"` はメモリストアのように1プロセス内の状態、`"host"` は SQLite ファイルやファイルオブジェクトストアのように1台のマシン上の状態、`"shared"` は D1、KV、R2 のようにマシン間で共有される状態です。スコープはアプリが選ぶオプションではなく、実装自身の性質としてストアが宣言します。`:memory:` で開いた SQLite ストアは `"process"`、ファイル上の同じストアは `"host"` と宣言し、スコープ宣言のないカスタムストアはフレームワークが受け取る場所で弾かれます。遅延ストアは `defineDeferredSessionStore(init, { scope: "shared" })` のようにスコープを事前に宣言し、`init` が返すストアも同じスコープを宣言しなければなりません。 遅延値は環境から明示的に bind します。`bindDeferred(env, [deferredStore, deferredSessions])` は、遅延ストアやセッションのラッパーを含め、列挙された各遅延値を列挙順に bind します。列挙が宣言のすべてであり、グローバルレジストリは無く、何も自動で bind 対象に登録されません。そのためリストから漏れた遅延値は bind されないままになります。空のリスト、`bind(env)` を持たない要素、同じ値の重複列挙は宣言エラーです。ある要素の bind が失敗した場合、エラーはその index を名指しし、それより前の要素は bind 済みのままになります。

この宣言は、デプロイ先が変わったときにストアが保証を黙って緩めないためのものです。Cloudflare Workers では isolate ごとに `"process"` ストアのコピーが分かれるため、レート制限のカウンタは isolate ごとに分裂し、ある isolate が書いたセッションは別の isolate から見えません。そのため Workers では、レート制限ストア、エンドポイント冪等性ストア、セッションストアが `"process"` を宣言していると、それを使うエンドポイントやセッションマネージャを名指しして起動を拒否します。Workers では D1 実装のような `"shared"` ストアを使うか、アプリを単一の Node プロセスで実行してください。

## サイトの基底URL

`kamski.config.ts` の `site` 宣言は、アプリが配信されるオリジンです。たとえば `https://example.com` と書きます。パス接頭辞の下での配信は未対応のため、`https://example.com/blog` のようにパスを持つ値は宣言時にエラーになります。オリジンだけを宣言してください。サイトマップ、canonical リンク、Open Graph URL、hreflang の代替リンクはこの値から組み立てられ、同じ値がサーバー側のコードにも届きます。`createCtx` は第2引数の `server.site` として受け取るので、アプリはそれを ctx に持てます。

```ts
// kamski.config.ts
export default defineConfig({
  site: "https://example.com",
  siteOverrideEnv: "SITE_URL",
  title: "My app",
});

// kamski.server.ts
export function createCtx(_env: unknown, server?: ServerContext): AppCtx {
  return { site: server?.site };
}
```

`absoluteSiteUrl(site, path)` はサイト相対パスをオリジンに結合します。`absoluteSiteUrl("https://example.com", "/reset-password")` は `https://example.com/reset-password` です。パス接頭辞を持つ site の値はここでもエラーになります。site が宣言されていない場合は相対URLを返さず例外を投げるので、パスワード再設定リンクや OAuth のリダイレクト URI が黙ってオリジンを失うことはありません。フレームワークがリクエストの `Host` ヘッダから基底URLを組み立てることはありません。

`siteOverrideEnv` は、設定されているときにサーバー側コード向けに `site` を上書きする環境変数を1つ名指しします。その値もパス接頭辞のないオリジンです。プレビューやステージングのデプロイが、再設定リンクや OAuth のリダイレクト先を自分自身に向けるための仕組みです。優先順位はそのとおりで、名指しされた変数が設定されていればその値、なければ宣言された `site` です。それ以外は参照しません。サイトマップと canonical リンクは宣言された `site` を使い続けるので、プレビューのデプロイが canonical なオリジンであるとは主張しません。

バックエンドを単独で使う場合は、同じ宣言を ctx を組み立てる場所で解決します。`@kamski-js/backend` の `resolveSite({ site, siteOverrideEnv }, env)` がオリジンを返し、`absoluteSiteUrl` が同じ規則でパスを結合します。

## ページネーション

`paginate(items, { page, perPage })` はメモリ上のリストから1ページ分を切り取ります。ページの load では `@kamski-js/frontend` から、エンドポイントのハンドラでは `@kamski-js/backend` から、両方で共有するモジュールでは `@kamski-js/core` から import します。戻り値は `Paginated<T>`、すなわち `{ items, page, perPage, total, totalPages }` です。並び順は呼び出し側の責任です。先に絞り込みと並べ替えをしてから paginate してください。`paginate` は入力を並べ替えず、変更もしません。

エンドポイントは同じ契約を `@kamski-js/backend` の3つの部品で宣言します。`paginationQuery({ defaultPerPage, maxPerPage })` が型変換付きの `page` と `perPage` フィールドをクエリスキーマへ展開し、`paginatedOutput(itemSchema)` が応答の形を宣言し、`paginateQuery(items, input.query, { defaultPerPage, maxPerPage })` が宣言した既定値を適用します。宣言が省略したときの既定値は1ページ20件、最大100件です。

```ts
import { paginateQuery, paginatedOutput, paginationQuery } from "@kamski-js/backend";

input: { query: v.object({ ...paginationQuery({ defaultPerPage: 20, maxPerPage: 50 }) }) },
output: paginatedOutput(recordOutput),
return paginateQuery(filtered, input.query, { defaultPerPage: 20, maxPerPage: 50 });
```

意味論は固定されています。`page` と `perPage` は正の整数で、それ以外は例外を投げます。`total` はリスト全体の件数、`totalPages` は `total` を `perPage` で割って切り上げた値なので、空のリストは `totalPages: 0` を報告し、1にはなりません。末尾より先のページは空の `items` を返し、要求された `page` をそのまま返し、実際の `total` と `totalPages` を報告します。`paginate` 自体は末尾より先のページを丸めもせず、例外も投げません。空のリストを「1ページ中1ページ目」と表示するページは、表示する数だけを自分で下限1にします。データは0のままです。

末尾より先のページをどう扱うかは `paginate` ではなく transport が決めます。静的ページは存在するページだけを列挙するので、末尾より先のページは生成されず、その load は `notFound()` を返します。1ページ目が index ルートのときは、`extraPageNumbers(totalPages)` が残りのページ番号、2から `totalPages` までを `getStaticPaths` 用に列挙し、ページが最大で1つしかないときは何も列挙しません。

```ts
import { extraPageNumbers } from "@kamski-js/frontend";

getStaticPaths() {
  return extraPageNumbers(totalPages).map((page) => ({ params: { page: String(page) } }));
}
```

サーバーレンダリングのページは、扱いを自分の load で宣言します。`totalPages` で paginate し直して最終ページに丸める、`notFound()` を返す、空のページを描画する、のいずれかです。エンドポイントは `page` と `perPage` を入力スキーマで検証するので、不正な値や範囲外の値はハンドラが動く前に検証エラーになります。一方、形式の正しい末尾より先のページは、空の切片と `total`、`totalPages` を返します。これがクライアントの復旧に必要な情報です。そこでエラーを返したいエンドポイントは、エラーを宣言してハンドラから返します。

契約は総数と切片です。store やデータベースに裏付けられたリストは総数を数え、たとえば limit と offset で切片を取得し、同じ `Paginated<T>` の形を組み立てます。`paginate` はその契約のメモリ上の形で、コンテンツコレクションや絞り込み済みの配列に使います。kamski はページネーションの UI コンポーネントを提供しません。リンクやボタンは `page` と `totalPages` から組み立てるアプリ側のマークアップです。

## パスワード再設定、パスワード変更、メール outbox

パスワード再設定は、2つの store 契約の上に立つ一対のエンドポイント宣言です。フレームワークが不変条件を持ち、ユーザーモデル、パスワードポリシー、メールの文面はアプリが持ちます。パスワードのハッシュ化は宣言です。

```ts
// server/passwords.ts
import { definePasswordHasher } from "@kamski-js/auth";

export const passwordHasher = definePasswordHasher({
  algorithm: "pbkdf2-sha256",
  iterations: 100_000,
  saltBytes: 16,
  transport: "workers",
});
```

`passwordHasher.hash(password)` は毎回新しいランダム salt で `pbkdf2-sha256$<iterations>$<salt>$<hash>` を保存します。`passwordHasher.verify(password, stored)` はパラメータを保存文字列から読み戻すので、宣言を変えた後も古いパラメータで書かれたハッシュは検証でき、壊れた保存値は例外ではなく `false` を返します。`passwordHasher.verifyDummy(password)` は同じ導出を行って常に `false` を返し、実在しないアカウントでも実在する場合と同じコストにすべき経路で使います。`passwordHasher.needsRehash(stored)` は保存ハッシュが宣言より弱いかどうかを返します。宣言より少ない反復回数、短い salt、短いハッシュ、現在の形式の外にある保存値、または `transport: "workers"` 宣言で Workers 上限を超える反復回数が該当します。これにより宣言の反復回数を引き上げると保存ハッシュが実際に回ります。ログインで `verify` が成功した後、`needsRehash` が `true` ならパスワードを再ハッシュして保存し直してください。宣言より強い保存ハッシュは `false` で、上限を超えるハッシュを宣言した Workers transport の範囲に戻す場合を除き、この信号がハッシュを弱めることはありません。反復回数のデフォルトは 100,000 で、これは Cloudflare Workers の PBKDF2 上限（`WORKERS_PBKDF2_MAX_ITERATIONS`）でもあります。この上限は、OWASP Password Storage Cheat Sheet が PBKDF2-HMAC-SHA256 に推奨する 600,000 回の6分の1です。そのため Workers デプロイではこのハッシャーで推奨ワークファクタに届きません。宣言はそのトレードオフを隠さず明示します。推奨回数が必要な Node 専用アプリは、`transport: "node"` と 600,000 回以上を宣言してください。宣言では上限がかかる transport を名指しします。`transport: "workers"` は 100,000 を超える反復回数を宣言時に弾き、その宣言で上限を超える保存ハッシュを検証すると、実行時の `NotSupportedError` ではなく、上限と、直し方である再ハッシュまたはリセットを名指しする例外になります。100,000 を超える宣言には、このアプリを Workers で動かさないという宣言である `transport: "node"` の名指しが必要です。transport を名指ししないまま上限を超える反復回数は宣言エラーです。それでも実行環境が `NotSupportedError` で導出を拒否した場合、たとえば Node と宣言したハッシャーや上限を超える保存ハッシュが Workers に届いた場合は、反復回数と Workers の上限を名指しして投げ直します。

```ts
// endpoints/password-reset-request.ts
import { definePasswordResetRequestEndpoint } from "@kamski-js/auth";

export default definePasswordResetRequestEndpoint<AppCtx, User>({
  afterIssue: async (ctx) => {
    await ctx.jobQueue.enqueue("deliverMail", null);
  },
  findUser: (email, ctx) => ctx.users.find((user) => normalizeEmail(user.email) === normalizeEmail(email)),
  mail: (user, link) => ({
    body: `Hello ${user.name}, reset your password: ${link}`,
    html: `<p>Reset your password: <a href="${link}">Reset your password</a></p>`,
    subject: "Reset your password",
  }),
  rateLimits: [
    { limit: 3, store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
    { key: "ip", limit: 10, onMissingIp: "reject", store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  ],
  recipient: (user) => user.email,
  site: (ctx) => ctx.site,
  store: (ctx) => ctx.passwordReset,
  ttlMs: 30 * 60 * 1000,
  userId: (user) => user.id,
});

// endpoints/password-reset-confirm.ts
import { definePasswordResetConfirmEndpoint } from "@kamski-js/auth";

export default definePasswordResetConfirmEndpoint<AppCtx>({
  hashPassword: (password) => passwordHasher.hash(password),
  passwordPolicy: { maxLength: 128, minLength: 8 },
  rateLimits: [
    { key: "ip", limit: 10, onMissingIp: "reject", store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  ],
  store: (ctx) => ctx.passwordReset,
});
```

どちらのヘルパーも、宣言されたレート制限を少なくとも1つ必須とします。リクエスト側はリクエスト数を数え、キーはカスタムキーが宣言されていなければ trim して小文字化したメールアドレスです。確認側は失敗数を数え、成功でウィンドウをリセットし、トークンをキー関数に渡すことはありません。リクエスト側は既知・未知・不正な形式のメールアドレスのいずれにも `{ ok: true }` と答え、メールが作られるのは既知のアカウントだけです。`site(ctx)` が基底URLを返さない場合、すべてのリクエストはアカウント検索の前に拒否されるので、再設定リンクがリクエストの Host から組み立てられることはありません。確認側は未知・期限切れ・置き換え済み・再利用のトークンのいずれにも同じ `400 { error: "invalid_token" }` を返します。パスワードポリシーはアプリが `passwordPolicy` として宣言し、フレームワークが入力スキーマで強制するので、拒否されたパスワードでトークンが消費されることはありません。新しいパスワードのハッシュ化は、宣言した hasher の `hash` を通ります。


ログイン中のユーザーのパスワード変更も同じ形です。`definePasswordChangeEndpoint` はセッション要件と CSRF 要件を必須とし、現在のパスワードをアプリ経由で検証し、同じ credential テーブル宣言の上のパスワード変更 store を通してパスワードを変更します。

```ts
// endpoints/password-change.ts
import { definePasswordChangeEndpoint } from "@kamski-js/auth";

export default definePasswordChangeEndpoint<AppCtx, SessionData>({
  csrfRequirement,
  hashPassword: (password) => passwordHasher.hash(password),
  onChanged: async (changed, session, ctx) => {
    await ctx.sessions.updateSession(session.id, { ...session.data, version: changed.epoch });
  },
  passwordPolicy: { maxLength: 128, minLength: 8 },
  rateLimits: [
    { key: "session", limit: 5, store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
    { key: "ip", limit: 10, onMissingIp: "reject", store: (ctx) => ctx.rateLimitStore, windowSeconds: 900 },
  ],
  sessionRequirement,
  store: (ctx) => ctx.passwordChange,
  userId: (session) => session.data.userId,
  verifyCurrentPassword: async (userId, password, ctx) => {
    const credential = await ctx.db.credentialFor(userId);
    if (credential === undefined) {
      return (await ctx.verifySeedPassword(userId, password))
        ? { expectedPasswordHash: null }
        : null;
    }
    return (await passwordHasher.verify(password, credential.passwordHash))
      ? { expectedPasswordHash: credential.passwordHash }
      : null;
  },
});
```

`verifyCurrentPassword` は、現在のパスワードが一致しない場合は `null` を返し、一致する場合は変更時にまだ存在しなければならない保存済みハッシュを名指しします。credential 行がまだ無い場合は `expectedPasswordHash` として `null` を返すので、パスワードがまだ credential テーブルの外にあるアカウントは、最初の変更でその行を実体化します。store 契約は `atomicity: "transactional"` の下の `changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically` です。1つのトランザクションで、期待するハッシュを確認し、新しいハッシュを書き、credential epoch を増やし、そのユーザーの未使用の再設定トークンを無効化します。現在のパスワードが一致しない場合と、リクエストの途中で credential が変わった場合は、同じ `400 { error: "invalid_current_password" }` を返します。レート制限は必須で、失敗数を数え、成功でリセットし、別のキーが宣言されていなければセッションをキーとします。epoch の増加によりそのユーザーの他のセッションはサインアウトされます。現在のセッションがサインインしたままになるのは、上記のように `onChanged` がそれを新しい epoch へ移した場合だけであり、その宣言が無ければ現在のセッションも他と一緒にサインアウトされます。登録とメール確認はフレームワークの一部ではありません。アカウント作成はアプリ側のコードのままであり、作成されたアカウントが行き着く先が credential テーブルです。

store 契約は、要求する原子性を名前で明示します。パスワード再設定 store は `atomicity: "transactional"` を宣言し、`issueReplacingPreviousAndEnqueueingMailAtomically` と `redeemClaimingTokenUpdatingPasswordAndEpochAtomically` を提供します。これらを原子的にできない store は、単一プロセスのメモリ store を含め、黙って弱められるのではなく拒否されます。発行は、そのユーザーの以前のトークンをすべて無効化し、新しいトークンを記録し、メールを outbox に挿入するまでを1つのトランザクションで行います。引き換えは、トークンの claim、そのユーザーの他のトークンの無効化、新しいパスワードハッシュの書き込み、credential epoch の増加を1つのトランザクションで行うので、引き換えに勝つのはちょうど1つだけで、既存セッションは古いバージョンを見ることになります。トークンはプラットフォームの CSPRNG による32バイトで、単回使用・期限付きであり、保存されるのは SHA-256 ハッシュだけです。credential テーブルはアプリのもののままです。store 宣言はそのテーブル名と、ユーザーID・パスワードハッシュ・epoch の各カラム、そして最初の再設定前に credential が持つ epoch を名指しします。

メール outbox は、再設定を除いた同じ契約です。`insertIfAbsent` は呼び出し側が選んだ冪等キーの下にメッセージを記録し、同じキーを再び挿入すると2つ目ではなく既存のエントリが返ります。メールの原因となった業務更新と同一トランザクションで outbox 行を挿入することがこのパターンの要点です。両方がコミットされるか、どちらもされず、配送は後から relay が行います。store は `atomicity: "transactional"` か `"single-process"` を宣言します。メモリ store は単一プロセスのもので、原子的に claim できない store は拒否されます。メッセージは必須のテキスト `body` を持ち、その代替として `html` を添えられます。`multipart/alternative` と同じ形で、送信者は両方を受け取り、どちらか一方から他方が生成されることはなく、html だけのメールは受け付けません。再設定エンドポイントの `mail` 宣言も同じ組を返します。

配送は、宣言されたポリシーの上の relay です。

```ts
import { defineMailOutboxPolicy, relayMailOutbox } from "@kamski-js/stores";

export const mailOutboxPolicy = defineMailOutboxPolicy({
  backoffBaseMs: 60_000,
  backoffMaxMs: 3_600_000,
  bodyRetention: "clear-on-terminal",
  leaseMs: 60_000,
  maxAttempts: 5,
});

await relayMailOutbox(ctx.mailOutbox, ctx.sendMail, mailOutboxPolicy);
```

relay は期限の来たエントリを lease の下で claim するので、lease が生きている間は2つの relay が同じエントリを送ることはなく、結果を記録できるのは lease の保持者だけです。失敗した試行は試行ごとに倍になる `backoffBaseMs`（上限 `backoffMaxMs`）だけ待ち、試行回数の予算を使い切るとエントリは dead letter になります。dead letter は本文が保存されている間、同じ冪等キーで再投入できます。送信者はメッセージと一緒に冪等キーを受け取ります。配送は at-least-once だからです。遅い送信の途中で lease が切れたり、送信後・記録前にプロセスが死んだりすると、relay は再び送ります。メールプロバイダが重複排除できる場合はキーを渡してください。`bodyRetention` は保存された本文と html 代替の扱いを宣言します。`"clear-on-terminal"` は送信・dead・キャンセルの時点で消し、`"clear-on-sent"` は調査のために dead letter とキャンセルでは残し、`"retain"` は常時残します。再設定リンクのような秘密を含むメールは `"clear-on-terminal"` を宣言します。relay の guard は、後の変更に置き換えられたメールについて、claim したエントリを送信せずキャンセルできます。期限が来ていてフィールドがテーブルスキーマに合わない行は配送失敗ではなく壊れた行です。`claimDue` はその行を、行を特定するエラーを `last_error` に記録した dead letter として隔離し、読める claim 済みエントリを壊れた行のメッセージと一緒に返します。relay は claim の残りを配送してから、隔離した各行を id・冪等キー・rowid で名指しし、直すか削除すべきテーブルを示す例外を投げます。そのため毒行1つで relay 全体や後続のメールが止まることはなく、次の relay は進みます。壊れた行自体を読む場合、たとえば `list` 経由では、その行を直すか削除するまで行を特定する例外が投げられます。パスワード再設定の引き換えが読み戻す壊れた credential 行も、同じく行を特定する形で名指しされます。

SQLite と D1 の実装は `@kamski-js/stores/sqlite` と `@kamski-js/stores/d1` に `createSqliteMailOutboxStore`、`createSqlitePasswordResetStore`、`createSqlitePasswordChangeStore`、`createD1MailOutboxStore`、`createD1PasswordResetStore`、`createD1PasswordChangeStore` として入っています。SQLite store は `path` か、包むデータベースがメモリ上（`"process"`）かこのマシンのファイル（`"host"`）かを宣言する `createSqliteDriver(db, scope)` による共有 `driver` を取るので、outbox、再設定トークン、アプリの credential テーブルを1つのデータベースファイルと1つのトランザクションに置けます。D1 では原子的な操作はそれぞれ1つの `batch` であり、D1 はそれを isolate をまたいで単一トランザクションとして実行します。フレームワークのテーブルは `kamski_mail_outbox` と `kamski_password_reset_tokens` で、無ければ作られます。

## バックグラウンドジョブ

各ジョブは payload schema と handler を宣言します。payload の無いジョブは `v.null()` を宣言し、どの transport でも payload は `null` です。schema は wire 上の payload そのものを表すので、`v.coerce` のような変換 schema は拒否されます。payload は enqueue 時、schedule の宣言時、そして handler の実行前にもう一度検証されます。実行時に検証に失敗した payload は決定的なエラーです。再試行されず、memory queue では dead letter へ、Cloudflare queue では dead letter queue へ渡り、どちらでも `onError` が報告します。payload は両 transport とも 131072 バイトのメッセージ上限の中で JSON として queue を渡るので、payload は null、真偽値、有限の数値、文字列、配列、またはそれらからなる plain object です。class instance、`Date`、`Map`、file 値、循環参照、`undefined` のフィールドは enqueue 時に拒否されます。識別子を渡して、データは handler で読み込んでください。enqueue は payload の snapshot を取るので、後の変更は handler に届きません。schedule の payload は宣言時に snapshot されて凍結されるので、複数の schedule で1つのオブジェクトを共有しても、handler が変更しても、後の occurrence は変わりません。

```ts
import { defineJobs } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export const jobs = defineJobs({
  jobs: {
    sendNotice: {
      handler: async (ctx: AppCtx, payload) => {
        await ctx.sendNotice(payload.noticeId);
      },
      idempotency: {
        onPayloadMismatch: "reject",
        retainCompletedMs: 86_400_000,
        retainPendingMs: 3_600_000,
        scope: "job",
      },
      payload: v.object({ noticeId: v.string({ minLength: 1 }) }),
    },
    tick: { handler: async (ctx: AppCtx) => ctx.tick(), payload: v.null() },
  },
  queue: {
    node: { concurrency: 2, maxPending: 1000, transport: "memory" },
    workers: {
      binding: "JOBS",
      consumer: { batchSize: 10, batchTimeoutMs: 5000, maxConcurrency: 5 },
      transport: "cloudflare",
    },
  },
  schedules: [
    { cron: "0 * * * *", id: "hourly-tick", job: "tick", overlap: "skip", payload: null, timeZone: "UTC" },
  ],
});
```

queue は framework が所有します。`queue` 宣言は runtime ごとに transport を名指しします。`concurrency`、`maxPending`、`deadLetterRetainMs` の上限を持つ `"memory"`、queue の `binding` 名と consumer の `batchSize`、`batchTimeoutMs`、`maxConcurrency`、`deadLetterQueue` 設定を持つ `"cloudflare"`、または `{ binding, ctx, env, jobs }` を受け取って queue を返す `producer` factory を持つ `"custom"` です。既定値は Node では memory queue、Workers では Cloudflare binding `"JOBS"` なので、binding 名の宣言場所はちょうど1つです。`kamski.config.ts` の `cloudflare.queueBindings` は consumer を持たない producer 専用 binding の宣言となり、jobs の binding をそこに繰り返すとビルドエラーになります。ビルドは producer binding と consumer を jobs 宣言から生成します。`max_retries` は宣言された `maxAttempts` の最大値から1を引いたもので、dead letter queue は既定で `<queue>-dlq`、`deadLetterQueue: false` の宣言で省略され、batch 設定は宣言されたときだけ現れます。ビルドはその queue への `<binding>_DLQ` producer binding も生成し、consumer は、handler の最終失敗、payload 検証の失敗、不正な envelope、またはジョブの `maxAttempts` を超えた再配送（handler は再度実行されません）を ack する前に、元のメッセージ本文をそのままそこへ送ります。エラー自体は envelope の `id` で対応付けられて `onError` から報告されます。本文の送信に失敗した場合や、古いデプロイに生成された binding が無い場合は、ack せず再試行するので、本文は消えずにプラットフォームの再試行で dead letter queue へ届きます。そのため送信後の crash では同じ `id` の複製が残ることがあります。`deadLetterQueue: false` の宣言は、Cloudflare に dead letter の本文を残さない明示的な選択です。memory transport の `deadLetterRetainMs` は、memory queue が dead letter の本文を保持する長さを 60000 から 1209600000 ミリ秒までで宣言し、既定値は 345600000（4日）です。memory queue は保持期間の切れた letter を取り除きます。Cloudflare の queue 保持期間は queue 側の設定であり、kamski は宣言しません。cloudflare transport と custom transport に `deadLetterRetainMs` の欄はありません。本文がその期間保持されるため、秘密を含む payload は handler が読み込む識別子の向こうに置くか、Cloudflare では `deadLetterQueue: false`、memory transport では短い `deadLetterRetainMs` の向こうに置いてください。`*.workers.ts` variant がジョブを宣言するモジュールを置き換える場合は、trigger と consumer 設定は、Cloudflare で実行される宣言である workers bundle から読み取ります。

生成された entry は producer または memory queue を作り、`createCtx` が戻った後に ctx の `jobQueue` 契約フィールドへ埋めます。`createCtx` はそれを宣言せず、返してしまうとエラーになります。ctx の型は `JobQueueCtx<BaseCtx, Payloads>` で、`BaseCtx` は `createCtx` の戻り値です。ジョブ handler も同じ ctx を受け取るので、handler は `ctx.jobQueue` から後続のジョブを enqueue できます。`ctx.jobQueue` の型は狭いままです。`enqueue` と `delayPolicy` だけで、`drain` や `deadLetters` はありません。未宣言のジョブ名や不正な payload は、何も送られる前に拒否されます。各 queue は delay の方針を `queue.delayPolicy` として宣言します。memory queue は 2147483647 までのミリ秒単位の遅延を正確に受け付け、Cloudflare queue は遅延を秒単位に切り上げて最大 43200000 まで受け付けます。enqueue の結果は丸め後の `effectiveDelayMs` を報告します。Node の shutdown では schedule runner が止まり、HTTP が drain し、その後 memory queue が lifecycle の `drainTimeoutMs` の範囲で drain します。それでも残ったジョブはプロセスとともに捨てられます。`createQueueProducer(binding, jobs)` と `createMemoryJobQueue({ ctx, jobs })` は、backend を単体で使う場合や custom producer の中で使う場合のために残ります。 custom producer factory は `JobProducer` を返します。`JobProducer` は runtime hook をすべて明示的に宣言します。`deadLetters`、`drain`、`enqueueOccurrence`、`pendingCount` はそれぞれ関数か `null` で、`enqueue` と `delayPolicy` も宣言します。hook を `null` と宣言することは、その hook についての明示的な send-only の選択です。省略、未知のフィールドの追加、不正な `delayPolicy` の宣言は、フィールドを名指しする起動時エラーになります。`createQueueProducer` は `drain`、`deadLetters`、`pendingCount` を `null` と宣言し、実際の `enqueueOccurrence` を持ちます。`createMemoryJobQueue` は4つの hook をすべて宣言します。どちらかへ委譲する custom producer は、そのまま返すか、`wrapJobProducer(producer, { enqueue, delayPolicy })` で包んでください。`wrapJobProducer` はすべての hook を委譲し、上書きできるのは `enqueue` と `delayPolicy` だけです。`enqueueOccurrence: null` と宣言すると、schedule の occurrence は素の enqueue へ退行します。handler は `scheduleId: null` と `scheduledAt: null` を受け取り、プロセス内の overlap 検査は失われ、occurrence の重複排除と overlap skip の強制は `dedupeStore` の claim だけが担います。

schedule は `defineJobs` の `schedules` に一度だけ、必須の `timeZone: "UTC"` とともに宣言します。cron 式は Node でも Cloudflare でも常に UTC で実行されるので、現地時刻は宣言の中で UTC に変換し、他のタイムゾーンは受け付けません。ビルドは server 宣言から schedule を読み取り、曜日を Cloudflare の番号付け（1 が日曜）に変換し、生成された異なる式ごとに trigger を1つ登録して、Cloudflare の cron trigger を生成します。複数のジョブが1つの式を共有できます。`kamski.config.ts` に別の cron 宣言は無く、残っている `cloudflare.crons` は拒否されます。 cron 方言は部分集合です。フィールドは minute、hour、day-of-month、month、day-of-week のちょうど5つで、秒や年のフィールドはありません。値は数値のみで、範囲は minute 0-59、hour 0-23、day-of-month 1-31、month 1-12、day-of-week 0-7 です。0 と 7 はどちらも日曜です。各フィールドには `*`、カンマリスト、範囲 `a-b`、ステップ `*/n` と `a-b/n` が使えます。`JAN` や `MON` のような名前、`@daily` のような別名、`L`、`W`、`#`、`?` の拡張は受け付けず、宣言エラーになります。日のフィールドは、全ての日をカバーしない場合に制限されているとみなします。`*/2` は制限に数え、`*/1`、`1-31`、`0-6` は綴りによらず制限に数えません。day-of-month と day-of-week の両方が制限されている場合、どちらかのフィールドに一致すればその日は一致します。Cloudflare は2つのフィールドの結合規則を文書化していないため、ビルドはそれに依存しません。そのようなスケジュールは Cloudflare trigger を2本生成します。1本は day-of-month を持ち day-of-week が `*`、もう1本は day-of-week を持ち day-of-month が `*` です。両方のフィールドに一致する日は day-of-month 側の trigger だけがジョブを実行するため、`dedupeStore` の宣言の有無によらずちょうど1回だけ発火します。`2/5` のような範囲なしステップは、他の cron 方言で意味が割れるため、`*/5` と `2-59/5` のどちらを書くべきかを名指しする宣言エラーになります。

cron の発火は occurrence で、schedule の同一性と予定時刻で識別されます。schedule の同一性は宣言された `id`、既定では `<job>:<cron>` で、同じ同一性に解決される2つの schedule は宣言エラーです。既定では occurrence は手動の仕事と同じ queue へ enqueue されるので、`maxAttempts` と `retryDelayMs` は schedule されたジョブにも enqueue されたジョブとまったく同じように効き、handler は `job.scheduleId` と `job.scheduledAt` を見ます。schedule に `delivery: "direct"` を宣言することは、handler を tick の中で実行し、次の tick を再試行とする明示的な選択です。1以外の `maxAttempts` や `retryDelayMs` を宣言したジョブの direct schedule は宣言エラーです。そうでなければそれらの設定が黙って無効になるからです。`overlap: "skip"` は、同じ schedule の前の occurrence がまだ pending または実行中の間、occurrence を落とします。既定の `"allow"` は並行に実行します。Node では `catchUp: "latest"` が起動時に直近の逃した occurrence を1回発火し、既定の `"skip"` は逃した occurrence を捨てます。Cloudflare の cron trigger に catch-up はありません。同じ occurrence を2回発火することは duplicate で、handler は再度実行されません。共有の `dedupeStore` があれば occurrence の重複排除と overlap の skip はプロセスをまたいで効きます。無ければ各プロセスが自分の occurrence を発火するので、handler は冪等でなければなりません。Cloudflare で `dedupeStore` が無い場合、overlap の skip は isolate をまたいでは保証されません。

`id` は相関IDにすぎません。重複してよく、重複排除はしません。重複排除はジョブごとに `idempotency` として宣言し、そのようなジョブの enqueue では、重複を落とす根拠である `idempotencyKey` を必ず渡します。idempotency を宣言していないジョブにキーを渡すことは拒否されます。idempotent なジョブの scheduled occurrence では、occurrence の同一性がキーとして自動で渡されます。宣言が方針の全体を述べます。`scope` は、異なるジョブで同じキーを別物とする `"job"` か、ジョブをまたいでキーを共有する `"queue"` です。`retainPendingMs` は、ジョブが pending、実行中、再試行待ちの間 claim を保持する長さです。`retainCompletedMs` は成功後に保持する長さで、`0` なら完了時に解放します。dead letter になったジョブはキーを直ちに解放するので、再度 enqueue できます。`onPayloadMismatch` は、異なる payload でキーを再利用したときの扱いを決めます。`"reject"` は enqueue を拒否し、`"duplicate"` は落とします。結果は判別可能な形です。`{ kind: "enqueued", id, effectiveDelayMs }`、または元のジョブの id を持つ `{ kind: "duplicate", id, idempotencyKey }` です。

Cloudflare Queues には冪等性の原始機能が無いので、idempotency を宣言したジョブの producer と consumer は `defineJobs` 宣言の `dedupeStore` を必須とし、無ければキーを黙って無視せず起動を拒否します。`@kamski-js/stores/d1` の `createD1JobDedupeStore` が Workers 向けの永続ストアで、通常は `defineDeferredJobDedupeStore` で環境から bind します。`createMemoryJobDedupeStore` はテストと単一プロセス向けです。memory queue は queue instance の中で重複排除します。重複排除は enqueue 側だけのもので、exactly-once な実行は得られません。遅延したジョブが実行される前に lease が切れることも、queue がメッセージを再配送することもあるので、handler 自身が依然として冪等である必要があります。handler はその根拠として使えるよう、キーを `job.idempotencyKey` で受け取ります。

テストでは queue を手組みせず、testing 入口の harness を使います。`@kamski-js/backend/testing` または `@kamski-js/frontend/testing` の `createJobsHarness({ jobs, createCtx })` は、`concurrency` や `maxPending` の上書きが渡されなければ宣言された Node の memory の上限と `deadLetterRetainMs` を使って、`ctx.jobQueue` を memory queue で埋め、`{ ctx, queue, drain, deadLetters, pendingCount, fireSchedule, fireCron }` を返します。宣言された Node transport が `"memory"` でない場合は、黙って memory queue に置き換えず、queue の選択が必須です。`queue: "memory"` は宣言された producer を作らず、隔離された memory queue で handler を実行します。`queue: "declared"` は本番の runtime 経由で宣言された producer を実行し、`runtime: "node"` または `runtime: "workers"` が transport を選び、`env` がその binding を供給するので、宣言された producer の副作用はそのまま残り、`env` の queue binding は実際の envelope を受け取ります。declared モードでは、宣言された producer がその hook を `null` と宣言していると、`drain`、`deadLetters`、`pendingCount` はエラーを投げます。`fireSchedule(id, scheduledAt)` と `fireCron(cron, scheduledAt)` は、どちらのモードでも重複排除と overlap の方針を含め、本番と同じ経路で occurrence を発火し、判別可能な結果（`"enqueued"`、`"duplicate"`、`"skipped-overlap"`、または `"ran"`）を返します。dead letter は `{ attempts, deadAt, errorName, id, idempotencyKey, name, payload, scheduleId, scheduledAt }` で、`deadAt` は dead letter になって宣言された保持期間が始まった時刻です。手動で enqueue されたジョブでは `scheduleId` と `scheduledAt` は null です。

## プラグイン

プラグインは `kamski.config.ts` に、名前と、参加する realm ごとのモジュール参照を宣言します。build realm はレンダリング後にファイル群を出力ディレクトリへ書き、server realm はミドルウェアと dispatch hooks を提供し、vite realm はクライアントとサーバーのバンドルへ Vite プラグインを提供します。prepare realm は、Vite の外で動いてビルドが読むファイル群を書くツールのために、アプリを走査する前にアプリルート内の宣言されたファイル群を生成します。

```ts
// kamski.config.ts
export default defineConfig({
  plugins: [
    definePlugin({
      name: "tailwind",
      prepare: { export: "tailwindPrepare", module: "./lib/prepare.ts" },
    }),
  ],
  requiredAssets: ["style.css"],
  title: "My app",
});

// lib/prepare.ts
export const tailwindPrepare = definePreparePlugin({
  inputs: ["styles/**/*.css", "routes/**/*.tsx", "islands/**/*.tsx"],
  outputs: ["public/style.css"],
  generate: async ({ root }) => {
    await execFileAsync(join(root, "node_modules/@tailwindcss/cli/dist/index.mjs"), [
      "-i",
      "styles/input.css",
      "-o",
      "public/style.css",
    ], { cwd: root });
  },
});
```

prepare プラグインは宣言順に直列実行され、ルート・アイランド・エンドポイントの走査より前に走ります。各プラグインの実行後、宣言された出力はすべて存在しなければならず、欠けていればビルドはそのプラグインを名指して失敗します。出力はアプリルート内の相対パスで、2つのプラグインは異なる出力を宣言します。dev では prepare プラグインは起動時に走り、宣言した入力 glob に一致するファイルが変わったとき、そのモジュールや設定が変わったとき、宣言した出力が欠けたときに再実行されます。入力 glob はアプリルート相対で、`*`、`?`、パスセグメント全体としての `**` を使えます。ビルドは毎回 prepare プラグインを実行するので、宣言された出力はタイムスタンプ比較ではなく現在の入力から再生成されます。`requiredAssets` は生成されたアセットが `public/` に存在して空でないことを宣言するもので、その検査はサーバーバンドルの構築前に走ります。prepare プラグインが無い場合、`requiredAssets` は存在だけを検査し、古い生成物でもビルドは成功するので、生成器を prepare プラグインとして宣言することが鮮度を保ちます。

## コンテンツ

コレクションは `kamski.content.ts` で宣言します。各コレクションは、エントリをどこに埋め込むかを `runtime: "build"` または `runtime: "server"` で宣言します。

```ts
import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections } from "@kamski-js/content";

export default defineCollections({
  guides: defineCollection({
    type: "content",
    trust: "author",
    runtime: "build",
    dir: "content/guides",
    schema: v.object({ title: v.string() }),
  }),
  products: defineCollection({
    type: "data",
    runtime: "server",
    dir: "content/products",
    schema: v.object({ name: v.string(), price: v.number({ int: true, min: 0 }) }),
  }),
});
```

`"build"` コレクションはビルド時にだけ埋め込まれます。静的ページ、フィード、サイトマップ、OG 画像が読み、そのエントリはサーバーバンドルと Workers バンドルに入らないため、静的コンテンツのアーカイブが大きくなってもデプロイされるサーバーは大きくなりません。`"build"` コレクションを実行時に読むと、宣言を名指すエラーで失敗します。`"server"` コレクションはサーバーバンドルに埋め込まれ、サーバーページ、エンドポイント、ジョブ、検索から実行時に読めます。判断は宣言がすべてで、モジュールグラフから推測はしません。dev でも同じ分離を保ちます。静的ページ、フィード、404 と 500 のページはビルド用モジュールから描画され、サーバーページ、エンドポイント、ジョブは実行用モジュールから走るため、`"build"` コレクションの実行時読み取りは dev でも同じエラーで失敗します。

エントリは生成モジュール `#kamski/content`（`getCollection`、`getEntry`、`resolveReference`、`searchCollection`）から読みます。このモジュールは提供する全エントリを埋め込むためブラウザモジュールではなく、アイランドやブラウザ描画ページから import するとビルドが失敗します。アイランドはページ props でエントリを受け取るか、生成クライアント `#kamski/client` 経由でエンドポイントから読みます。エントリ型の型のみ import はブラウザコードでも使えます。

Markdown エントリは `body` を一度だけ格納します。`html` は初回アクセス時に body から描画してキャッシュし、`search: ["title", "body"]` と宣言した検索フィールドは格納された body を検索します。`"server"` の Markdown コレクションがある場合、Markdown レンダラーはサーバーバンドルの一部になります。`"build"` の Markdown コレクションはビルド時に描画され、エントリもレンダラーもデプロイされるバンドルに入りません。 Markdown は author-trusted なコンテンツです。Markdown コレクションは `trust: "author"` を、Markdown ページは frontmatter で `trust: author` を宣言し、どちらもアプリの作者がリポジトリ内で管理するファイルを名指しします。ユーザー生成 Markdown の描画は範囲外です。レンダラーは作者コンテンツから限定的な危険 HTML を取り除きますが、その除去は信頼できない入力に対する sanitizer の保証ではありません。ユーザーが書いた Markdown を描画するアプリは、HTML の前に専用の sanitizer を置くか、投稿をテキストとして描画します。

埋め込まれるコンテンツは、全ロケールを通じてエントリ数とサイズに比例して増えます。ビルドは、`"server"` コレクションの埋め込みが 512 KiB を超えたとき最大のコレクションを名指して notes に警告し、サーバーまたは Workers バンドルが 1 MiB を超えたときも警告します。`kamski analyze` はクライアントバンドルをファイルごとに、サーバー、Workers、生成コンテンツのサイズとともに報告します。ビルド時にだけ読むコレクションは規模によらず `"build"` が適し、`"server"` コレクションは上限のある集合に対する実行時検索と参照に適します。それを超えるコレクションは、バンドルではなくエンドポイントの背後のストアやデータベースに置くべきものです。

## 画像

`images/`（`imagesDir` が宣言するディレクトリ）配下の画像は、ビルド時に `images.widths` が宣言する幅、`images.formats` が宣言する形式と元の形式、`images.quality` の品質でレスポンシブなバリアントへ変換されます。変換は `@kamski-js/images` のデフォルト変換器が、そのパッケージの任意依存である sharp を通じて行います。独自の変換器を宣言するアプリには sharp は不要で、sharp が無い場合は、インストールするか `images.transformer` 宣言で置き換えるかを名指しするビルドエラーになります。デコードでは EXIF orientation をピクセルへ適用してから EXIF と ICC のメタデータを落とすため、orientation フラグに頼るスマホ写真も正しい向きで出ます。パスが宣言する形式と実際のデータが違う場合は、誤った名前のまま変換せず弾きます。元寸法・元形式のバリアントも含め、すべてのバリアントはデコードしたピクセルから宣言した品質で再エンコードされるため、EXIF（GPSを含む）・ICC・XMPなどの元メタデータは引き継がれず、アニメーション・16bit深度・HDR gain mapなどの元の特徴も保持されません。作成したバイト列のまま配信する必要がある画像は、`images/`ではなく`public/`へ置きます。宣言した品質は JPEG（mozjpeg）、WebP、AVIF の各エンコーダへ品質値として渡ります。PNG は可逆のため品質を使いません。エンコード結果のバイト列が sharp のバージョンやプラットフォームをまたいで同一であることは約束しません。そのためバリアントのキャッシュキーには、デフォルト変換器が変わると変わるバージョンが含まれます。アプリケーションは独自の変換器を `kamski.config.ts` にモジュールパスとして宣言します。

```ts
import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  images: { transformer: "./lib/image-transformer.ts", widths: [320, 640, 960], quality: 80 },
});
```

モジュールは変換器を `transformer` という名前付き export、または default export として export します。変換器は3つの async 関数を持つオブジェクトです。`decode(data, format)` は EXIF orientation を適用済みのデコード画像（RGBA ピクセルを持つ `{ data, width, height }`）を返し、`width` と `height` は表示上の寸法です。`resize(image, targetWidth)` はその幅へ縮小した画像を返し、`encode(image, format, quality)` はエンコード済みバイト列を返します。デフォルトのままにする部分を委譲するのは通常の書き方です。

```ts
import { defaultImageTransformer, type ImageTransformer } from "@kamski-js/images";

export const transformer: ImageTransformer = {
  decode: (data, format) => defaultImageTransformer.decode(data, format),
  resize: async (image, targetWidth) => resizeByBoxAverage(image, targetWidth),
  encode: (image, format, quality) => defaultImageTransformer.encode(image, format, quality),
};
```

変換が必要な画像が複数ある場合、ビルドは最大8つのワーカースレッドで並列に変換します。変換器モジュールは、検証されるメインスレッドで1回、画像を変換する各ワーカースレッドで1回 import されるため、トップレベルの初期化はワーカーごとに走り、ワーカー間やメインスレッドとの間で状態は共有されません。そのため変換器は、状態をワーカーごとに保ち、メインスレッド専用の API や単一インスタンスを前提とするシングルトンを避け、どのスレッドでも同じ入力に同じ出力を返します。画像が1枚だけの場合はメインスレッドで変換するため、モジュールは両方で動作しなければなりません。ワーカーでモジュールの読み込みに失敗した場合や変換器を export していない場合、ビルドは `images.transformer` を名指すエラーで失敗します。デフォルト変換器や同一プロセス内変換へのフォールバックは行いません。

生成されたバリアントは、アプリケーションに `node_modules` がある場合、デフォルト変換器でも独自の `images.transformer` でも `node_modules/.cache/kamski/images` 配下にキャッシュされます。キャッシュキーは、元画像、宣言された幅・形式・品質、そして変換器を対象とします。独自変換器の場合、変換器モジュールと、相対 import で到達するすべてのファイル（型のみ import や、JSON のように解析せずハッシュだけするファイルを含む）のハッシュを含みます。そのため、変換器やそれらのファイルを変更するとバリアントは再生成され、変更がなければ再利用されます。変換器グラフ内の相対 import はファイルへ解決できなければならず、動的 import は文字列リテラルの specifier を使わなければなりません。キーがそれらを追跡できるようにするためで、そうでない場合ビルドはファイルと specifier を名指して失敗します。`node:path` やパッケージ名のような bare specifier は名前だけが記録されるため、変換器が import するパッケージを更新してもキーは変わりません。そのような更新の後は `node_modules/.cache/kamski/images` を消してください。キャッシュには変換器の決定性も必要です。同じ入力には、出力にタイムスタンプ・乱数・カウンタを含めず、ビルドごとに同じバイト列を返さなければなりません。

画像は `images/` へ置く代わりに remote として宣言できます。`images.remote` が画像パスを https URL へ対応付けます（例：`images: { remote: { "cover.png": "https://example.com/cover.png" } }`）。ビルドはその URL を取得し、ローカル画像と同じバリアントとマニフェストエントリを生成します。URL は https で、認証情報やフラグメントを含んではならず、ローカル画像と同じ名前の remote 宣言はエラーです。取得の失敗、https からのリダイレクト、空または上限を超える応答は、宣言した画像を名指すエラーでビルドを失敗させます。キャッシュキーは取得したバイト列をハッシュするため、上流のバイト列が変われば次のビルドでバリアントが再生成されます。

## スタイル

ページ、レイアウト、アイランドから import された CSS は、CSS Modules を含め、1つのスタイルシートに集められ、すべてのドキュメントからリンクされます。 集められたスタイルシートは、build でも dev でも、server bundle の CSS を先に、client bundle の CSS を後にマージし、空のファイルと、内容全体が先行するファイルと重複するファイルを落とします。そのため、ページとアイランドの両方から import されたルールは2回現れ、2つの複製の間にある server だけのルールとのカスケードの同点では client 側の複製が勝ちます。各 bundle の内部の順序は、Vite が出力するモジュールグラフの順序に従います。`public/` へ生成されるスタイルシートはアプリ自身が置く別のリンクなので、集められたスタイルシートに対するカスケード位置は、そのリンクがドキュメント内に置かれた場所です。集められたルールはすべてアプリ自身の origin からスタイルシートとして配信されるため、これらの方式を使うアプリは、自身のマークアップにインラインの `style` 属性が無い限り、`csp.directives` に `'unsafe-inline'` の無い厳しい `style-src 'self'` を宣言できます。vanilla-extract や StyleX のように Vite 経由でスタイルを変換するツールは、`kamski.config.ts` に Vite プラグインとして宣言します。Tailwind CSS や Panda CSS のように外部でスタイルシートを生成するツールは prepare プラグインとして宣言します。生成器はビルドがアプリを走査する前に走って `public/` へ書き出し、`requiredAssets` でそのファイルの存在を宣言します。

## コマンドライン

`kamski build` は要約を出力します。ページ数・書き出したファイル数・エンドポイント数・スキップしたルート数、クライアント・サーバー・Workers のバンドルサイズ、そして重複を取り除き種類ごとに上限を設けて表示するビルド notes です。`kamski build --verbose` は書き出した全ファイル・全エンドポイント・スキップした全ルートと全 notes も列挙します。`kamski build --json` は機械可読なレポート（件数、ファイル・エンドポイント・スキップしたルート・notes の全リスト、バンドルサイズを持つ `version: 1` のオブジェクト）だけを出力し、スクリプトや CI から使えます。`kamski analyze` はクライアントバンドルをファイルごとに、サーバー、Workers、生成コンテンツのサイズとともに報告し、`--budget` でクライアント gzip サイズの上限を強制できます。

## 例

[`dogfooding/`](dogfooding/) ディレクトリには、動作するサンプルアプリケーションがあります。英日対応の記事サイト、商品カタログ、ショップ、ライブボード、写真投稿アプリ、管理コンソール、図書館、コミュニティホールの予約アプリです。さらに、Hono、Astro、Tailwind CSS、CSS Modules と vanilla-extract・Panda CSS・StyleX、外部の OpenAPI 型生成と組み合わせたアプリケーションが5つあります。

## パッケージ

| パッケージ | 役割 |
| --- | --- |
| `@kamski-js/cli` | `kamski` コマンド、新規アプリ作成、ビルド、開発サーバー |
| `@kamski-js/frontend` | ページ、アイランド、遷移、描画、生成クライアント |
| `@kamski-js/backend` | エンドポイント宣言、リクエスト処理、SSE、WebSocket、OpenAPI |
| `@kamski-js/auth` | セッション、CSRF 対策、パスワード再設定と変更のエンドポイント、認証機能 |
| `@kamski-js/content` | コンテンツコレクションと検索 |
| `@kamski-js/i18n` | ロケール、メッセージ、書式設定 |
| `@kamski-js/images` | 画像変換とレスポンシブ画像生成 |
| `@kamski-js/stores` | セッション、ページキャッシュ、レート制限、メール outbox、パスワード再設定と変更、オブジェクトストア |
| `@kamski-js/validation` | スキーマ宣言と検証 |
| `@kamski-js/core` | 共通ランタイム |

## ライセンス

MIT。[LICENSE](LICENSE) を参照してください。
