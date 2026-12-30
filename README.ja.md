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

角括弧のルートセグメントは、 `routes/articles/[slug].tsx` のようにパスセグメントを1つ束縛します。rest セグメントは残りのセグメントを配列として束縛します。`routes/browse/[...path].tsx` がその例です。各要素はデコード済みのセグメント1つなので、エンコードされたスラッシュを含むセグメントは1要素のままです（`["a/b"]` は `["a", "b"]` と区別されます）。静的ページは `getStaticPaths` で各レベルを同じ配列として列挙します。列挙する要素は安全な単一セグメントなので、`/` を含む要素は宣言できません。ページキャッシュのタグテンプレートでは、`{path}` はセグメントを `/` で連結した文字列に展開されます。

動的ページはパスパラメータを、サーバー描画・ブラウザ描画のページは読む検索パラメータを、エンドポイントと同じスキーマ語彙で宣言します。

```tsx
import { definePage } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";

export const page = definePage({
  params: v.object({ id: v.coerce.number({ int: true, min: 1 }) }),
  render: "server",
  searchParams: v.object({
    page: v.default(v.coerce.number({ int: true, min: 1 }), 1),
    tag: v.optional(v.array(v.string())),
  }),
  load: ({ params, searchParams }) => ({ id: params.id, page: searchParams.page }),
});
```

`load`、ページコンポーネント、レイアウト、`title`/`meta` は検証・変換済みの値を受け取ります。生のセグメント文字列や `URLSearchParams` は渡りません。`params` 宣言のない動的ページはビルドエラーで、`searchParams` 宣言のないページは空のオブジェクトを受け取ります。変換、必須と任意、既定値（書いた場所でのみ効く `v.default`）、繰り返しキーの扱いはスキーマが決めます。配列フィールドは全ての値を集め、スカラーフィールドは先頭の値を取ります。宣言のない検索キーは無視されて渡らず、`v.object(shape, { strict: true })` と書いた場合だけ拒否されます。スキーマに合わないパスパラメータは別のルートへ落ちずに `404` を返し、合わない検索パラメータは検証 issue 付きで `400` を返します。同じ宣言をサーバー、swap 遷移、SPA 遷移、ビルド時の全てで検証します。列挙した静的パラメータが合わなければビルドエラーになり、静的ページには `searchParams` を宣言できず、`cache.varyQuery` には宣言済みの検索フィールドしか書けません。Markdown ページは何も宣言せず、パラメータはセグメント文字列（rest セグメントは `string[]`）です。

`pageHref(page, pattern, input)` は同じ宣言からリンクを作るので、パラメータ名の綴り違いや型の違う値は型エラーになります。`pageHref(page, "/items/[id]", { params: { id: "7" }, searchParams: { page: "2" } })` は `"/items/7?page=2"` を返します。

ルート宣言の綴りが唯一の正規URLです。末尾スラッシュや連続スラッシュだけが異なるURLは、クエリ文字列を保ったまま正規URLへ `308` でリダイレクトし、対応するルートが無い変種は `404` を返します。配信は正規URLのみで、dev サーバー、ビルド済みサーバー、swap 遷移、SPA 遷移のいずれでも同じです。エンコードされたスラッシュ（`%2F`）やワイルドカードの捕捉値は書き換えません。ルート、エンドポイント、フィード、ヘルスチェックのパスを末尾スラッシュや連続スラッシュ付きで宣言するとビルドエラーになります（ルート `/` のみ例外）。静的出力では、描画したページとフィードの末尾スラッシュ変種へのリダイレクトを、自前の `_redirects` より前に `_redirects` へ書き出します。`_redirects` を無視する静的ホストや、`_redirects` で表現できない連続スラッシュ変種は、フレームワークではなくホストの挙動です。

prefetch は既定でオフです。ページは、名指しする transport の隣で opt-in します。`navigation: "spa"` または `navigation: "swap"` と `prefetch: { on: "intent", freshFor: "30s" }` を宣言し（Markdown ページは frontmatter で同じ組を宣言します）、宣言の意味はどちらの transport でも同じです。そのページへのリンクにホバー、フォーカス、またはタッチすると、クリック前に遷移のペイロードを取得し（SPA ではページ chunk と `load` の結果、swap では HTML）、`freshFor` のうちにリンクをたどれば再取得せずに再利用します。viewport から prefetch することはなく、ページビューは遷移が確定したときにだけ数えます。`no-store` や `private` と印された応答、`Set-Cookie` を持つ応答は保持も再利用もされません。宣言された mutation や認証の変化で保持中の prefetch はすべて破棄され、期限切れは再取得されます。認証への依存を観測できないページ——その印のない個人向け応答や、ヘッダが見えないカスタム `fetchHtml`——は prefetch の対象外です。個人向け応答には `private` か `no-store` を付けるか、ページを未宣言のままにしてください。

ページのインタラクティブな部分はアイランドとして切り出します。各アイランドはハイドレーションのタイミングを宣言します。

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

mutation には既定で JavaScript が必要です。生成フォームとアイランドは生成クライアントを使ってブラウザからエンドポイントを呼び、状態変更エンドポイントは宣言が無い限りその fetch transport のみを受理します。JavaScript が無効でも静的ページとサーバー描画ページは読め、通常のリンク遷移もできますが、サインインや生成フォームの送信など状態を変更する操作は実行されません。生成フォームの属性は `<form {...formControls.attrs} ref={formRef}>` のように form 要素へ spread してください（path params のあるエンドポイントでは `attrs(params)`）。hydration 前や JavaScript 無効時の送信は、フィールド値を URL に載せる代わりにエンドポイントへ POST され、エンドポイントはハンドラ実行前に HTML エラーで拒否して mutation は実行されません。JavaScript 無しで mutation を受理するエンドポイントは `transport: ["fetch", "form"]`（または `["form"]` のみ）と、ドキュメント遷移への応答 `formResponse: { redirect: "/thanks" }` または `formResponse: { page: "<!doctype html>..." }` を宣言します。応答宣言のない form 受理はビルドエラーです。宣言したエンドポイントへのネイティブ form 送信は、フォームフィールドを body として同じハンドラを実行し、成功時は宣言したリダイレクト先またはページを、失敗時は HTML エラーを返します。生成クライアントの multipart 送信は fetch transport のままで、ネイティブ form と混同されません。ビルドレポートと OpenAPI ドキュメントには各エンドポイントの transport が載ります。

## エンドポイント

各 API エンドポイントは、メソッド、パス、入力、出力、認証を宣言し、型付きクライアントも同じ宣言から生成されます。エンドポイントはエンドポイントディレクトリ（既定は `endpoints`）の `.ts` モジュールを走査して発見されます。それ以外の場所にある宣言は、そこにあるモジュールから import して再 export してください。発見が届かない宣言は build エラーになります。

```ts
// endpoints/echo.ts
import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ message: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ message: v.string() }),
    path: "/api/echo",
  },
  async (input) => ({ message: input.body.message }),
);
```

エンドポイントのパスも同じ方法で params を束縛します。rest セグメントはセグメントスキーマの配列で宣言します（`path: "/files/[...path]"` と `params: v.object({ path: v.array(v.string()) })`）。ハンドラは `string[]` を受け取り、生成クライアントは各要素をパーセントエンコードし、空配列ではセグメントを省略します。OpenAPI ドキュメントはパスを `/files/{path}` と書き、`x-kamski-rest` で印付けた配列パラメータを置きます。

エンドポイントは `GET`、`HEAD`、`OPTIONS`、`POST`、`PUT`、`PATCH`、`DELETE` のいずれかを宣言します。本文なしで応答するエンドポイントは `output: noContent()` を宣言します。ハンドラは何も返さないか、宣言済みヘッダを運ぶ場合は `withResponse(undefined, { headers })` を返し、応答は本文も content type も無い `204` になります。`HEAD` エンドポイントも `noContent()` を宣言して `200` で応答します。`HEAD` への本文出力とステータス `205` は宣言エラーです。

楽観的同時実行制御はアプリ側のコードとして残ります。version フィールドの所有者はアプリで、本文と、`responseHeaders` で宣言して `withResponse` で渡す `etag` 応答ヘッダの両方で返し、`if-match` を任意の `input.headers` フィールドとして宣言することで、タグが無い場合は `428`、古い場合は `412` を、現在の `etag` を運ぶ宣言済みエラー応答としてハンドラ自身が返します。生成クライアントは `{ body, headers }` を返します。`headers` には宣言済み応答ヘッダだけが小文字の名前で入り、`required: true` は `string`、それ以外は `string | undefined` と型付けされるので、`headers.etag` をそのまま次の `If-Match` に渡せます。宣言済みエラーは宣言済みヘッダを `DeclaredApiError` に運びます。エンドポイント間で共有するヘッダ宣言は `as const` でリテラル型を保ちます。応答ヘッダは `subscribe()` や `socket()` では読めません。

`v.email()` と `v.date()` は、メールアドレスと `YYYY-MM-DD` 形式の日付（うるう年の規則を含み、`2027-02-29` や年 `0000` は拒否されます）を検証し、値をそのまま通します。trim、小文字化、国際化ドメインの変換は行わず、正規化と日付の範囲はアプリ側の担当です。どちらも OpenAPI には `format` として、生成フォームのフィールド binding には `type` として届きます。パスワードリセット要求のように、形式不正のアドレスと存在しないアカウントへ同一の応答を返すべき場所では、`v.email()` の代わりに上限付き文字列を宣言し、ハンドラから一様に応答してください。


## ページキャッシュの無効化

キャッシュタグは `defineCacheTag` で一度だけ宣言し、そのタグを持つページと、無効化するエンドポイントで共有します。文字列タグはどこでも受け付けません。宣言はタグのテンプレートを持ち、`.for({...})` がプレースホルダを埋めるので、ストアには型付き参照から導いた通常のタグ文字列が渡ります。

```ts
// server/cache-tags.ts
import { defineCacheTag } from "@kamski-js/core";

export const booksTag = defineCacheTag("books");
export const bookTag = defineCacheTag("book:{slug}");
```

ページは `cache: { tags: [booksTag, bookTag], ttlSeconds: 60 }` に宣言を並べ、`withCacheTags(props, [bookTag.for({ slug })])` が load の返したタグを同じ形で足します。状態を変更するエンドポイントはすべて `invalidates` を宣言します。何も無効化しない場合は `invalidates: []` と明示し、項目自体の省略は宣言エラーです。安全なメソッドは無効化を宣言しません。宣言は静的なリスト `invalidates: [booksTag]` か、検証済みの入力とハンドラの結果から導く関数 `invalidates: ({ input, result }) => [booksTag, bookTag.for({ slug: result.slug })]` で、関数は非同期でもかまいません。`csv()` 出力は、応答が返る時点で完了していないため `invalidates: []` を宣言します。

フレームワークは、ハンドラの成功応答を検証した後に宣言を評価し、`defineServer` の `pageCacheStore` が束縛するのと同じストアで無効化を完了させてから応答します。宣言済みエラー応答、ハンドラの失敗、不正な結果では無効化せず、冪等性の再生でも再実行しません。手書きの無効化呼び出しは無く、`onFailure` 宣言もありません。無効化自体が失敗した場合は成功応答の代わりに `500` を返し、冪等性の claim を解放して再試行でハンドラを再実行します。変更は既に適用されている場合があるため、ハンドラはその再試行に耐える必要があります。静的なテンプレートはビルド時にページキャッシュ宣言と照合され、未知のテンプレートはビルドエラーです。ページの無いアプリでは、無効化宣言自体がビルドエラーです。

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

宣言された制限は毎リクエストすべて判定されます。`requests` を数える制限は、別の制限が拒否した場合でも消費されます。`failures` を数える制限は、ハンドラが宣言済みエラーを返した場合にだけ失敗を記録し、`resetOnSuccess` は宣言した制限だけをクリアします。拒否されたリクエストは `429` を返し、`retry-after` には拒否した制限の中で最も長い待ち時間が入ります。同じキーを2回宣言すると独立した2つのバケットになります。IP キーは IPv6 アドレスを `/64` プレフィックスで集約します。

`key: "ip"` の制限は `onMissingIp` の宣言が必須です。`"reject"` はクライアント IP が不明なリクエストを `429` で拒否し、`"shared"` は1つの共有バケットで数えます。カスタムキー関数は `info.clientIp` を `string | undefined` として受け取り、自身で決めます。クライアント IP は transport が供給します。Node はソケットの相手から、Workers は宣言された `trustedClientIpHeader` から、カスタムアダプタは `setClientIp` で供給します。不明な IP を拒否するエンドポイントがあるのに `trustedClientIpHeader` が宣言されていない場合、Worker は起動を拒否します。それ以外の転送ヘッダは無視されます。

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

クライアントはキーを `Idempotency-Key` ヘッダで送ります。1つの論理操作に1つのキーです。生成クライアントは宣言済みエンドポイントへの `request()` 呼び出しごとに新しいキーを生成し、同じ操作の再試行でキーを再利用しなければならない場合、たとえばカートが変わらない間1つのキーを保持するチェックアウトフォームでは、呼び出し側が `idempotencyKey` を明示的に渡します。宣言済みエンドポイントはキーの無いリクエストを `400`（`idempotency_key_required`）で、不正なキーを `400`（`idempotency_key_invalid`）で拒否します。キーは可視 ASCII 1〜512 文字です。冪等性を宣言していないエンドポイントへキーを送ることも `400`（`idempotency_key_not_declared`）です。`input.headers` に `idempotency-key` を自身で宣言したエンドポイントは、そのヘッダを自身で扱います。

キーはエンドポイントと、宣言が返すプリンシパルで区切られるため、2人のユーザーの同じキーは別の操作を指します。プリンシパルは例のように認証 requirement から取得します。公開エンドポイントでは入力からしか取得できず、その場合は誰も認証せずにキーを区切るだけです。キーを持つ最初のリクエストがキーをクレームしてハンドラを実行します。同じキー・同じ検証済み入力の繰り返しは、宣言済みエラー応答を含め、保存された応答を `idempotency-replayed: true` ヘッダ付きで再生します。同じキーで入力が異なる場合は `422`（`idempotency_key_reused`）、最初のリクエストがまだ実行中の繰り返しは `409`（`idempotency_in_progress`）を返します。少し待って同じキーで再試行してください。認証と入力検証はクレームより前に走るため、それらの失敗がキーを保持することはなく、レート制限による拒否は保存されません。この応答はエンドポイントの型付きエラーの一部であり、生成される OpenAPI ドキュメントにも、必須のヘッダパラメータと `x-kamski-idempotency` 拡張とともに出力されます。宣言済みエラー応答でないハンドラの失敗はクレームを解放します。

`retainPendingMs` は実行中のクレームが重複を止める期間を、`retainCompletedMs` は完了応答を再生する期間を（`0` は同時実行のガードだけを残します）、`maxStoredResponseBytes` は保存する応答の大きさを制限します。上限を超える応答は返されますが保存されないため、繰り返しは再実行されます。ストアは `maxEntries` でエントリ数を制限し、期限に近いものから追い出します。`createMemoryEndpointIdempotencyStore` はテストと単一プロセス用、`@kamski-js/stores/sqlite` の `createSqliteEndpointIdempotencyStore` は Node 用、`@kamski-js/stores/d1` の `createD1EndpointIdempotencyStore` は Workers 用で、通常は `defineDeferredEndpointIdempotencyStore` で環境からバインドします。再生が正直にできない場所では宣言時に弾かれます。安全なメソッド、raw・CSV・SSE・socket 出力、multipart ボディです。

保証はストアの宣言した[スコープ](#ストアのスコープ)の幅ちょうどであり、exactly-once 実行ではありません。実行中の保持はリースです。ハンドラの実行時間より長く宣言しないと、重複がキーをクレームして並行実行できます。再生は、完了保持の期限切れ、エントリの追い出し、応答の上限超過、完了記録の失敗でも早く終わります（最後の場合、応答は返され、失敗は `onError` で報告されます）。クレームを記録できない場合は `500` で拒否します。既に行われた副作用が再生で巻き戻ることはありません。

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

順序はフレームワークが所有します。他のボディと同じ `maxBodyBytes` 上限の中で raw バイトを読み、正確なバイト、署名ヘッダの値、ヘッダのコピー、ctx を渡して `verify` を呼び、その後にだけボディをパースして `input.body` へ検証し、ハンドラを実行します。`verify` が `true` 以外を返した場合、例外を投げた場合、署名ヘッダが無いか空の場合はいずれも同じ `400`（`webhook_signature_invalid`）を返し、ハンドラは実行されません。投げられた検証エラーは `onError` で報告されます。上限を超えるボディは検証前に `413`、宣言と異なるメディアタイプは有効な署名の後に `415` を返します。宣言できるメディアタイプは `application/json`、`+json` メディアタイプ、`application/x-www-form-urlencoded`（multipart ボディと同様に `v.coerce` と配列フィールドが使えます）、`text/plain` です。

署名が認証そのものなので、webhook エンドポイントは `auth: "public"` を宣言します。セッションや CSRF の requirement、安全なメソッド、multipart ボディ、ストリームや CSV の出力、署名ヘッダの `input.headers` への再宣言は宣言エラーです。`idempotency` は `webhook` と併用できません。プロバイダは `Idempotency-Key` を送らないためです。配信の重複排除はプロバイダのイベント識別子か状態遷移そのもので行ってください。shop の例では、繰り返された決済配信が注文を既に支払済みとして見つけます。レート制限は署名検証と入力検証の後に適用されるため、制限するのはハンドラであり検証の作業ではありません。生成される OpenAPI ドキュメントには、必須の署名ヘッダパラメータ、その `apiKey` セキュリティスキーム、宣言されたリクエストメディアタイプ、一様な `400`、`x-kamski-webhook` 拡張が出力されます。生成クライアントはエンドポイントに印を付け、呼び出しとフォーム生成を拒否します。


## CORS

クロスオリジンのブラウザ利用は endpoint ごとに `cors` で宣言します。宣言が名指すのは origin と応答ポリシーで、許可メソッドとリクエストヘッダは endpoint 宣言から導出します。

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

preflight（`Origin` と `Access-Control-Request-Method` を持つ `OPTIONS`）には、ハンドラも requirement もレート制限も実行せず、そのパスの宣言からフレームワークが答えます。宣言された origin とメソッドで、リクエストヘッダが導出済みか CORS セーフリスト済みだけなら `204` を返します。それ以外（`cors` 宣言のない endpoint への preflight を含む）は CORS 許可ヘッダなしの `403`（`cors_forbidden`）です。明示的な `OPTIONS` endpoint は実際の `OPTIONS` リクエストに引き続き答えますが、そこへの `cors` 宣言は拒否されます。

実際のリクエストでは、宣言された origin は endpoint を実行し、成功でもエラーでも応答に `Access-Control-Allow-Origin`（credentials なしのワイルドカードでのみ `*`、それ以外は正確な origin）、宣言時の `Access-Control-Allow-Credentials` と `Access-Control-Expose-Headers`、`Vary: Origin` が付きます。宣言されていないクロスオリジンの `Origin` は、ハンドラ実行前に同じ `403`（`cors_forbidden`）を返します。宣言は許可リストなので、CORS が応答を隠すだけであることを理由に、リスト外のブラウザ origin に対して状態変更 endpoint を実行しません。`Origin` のないリクエストと同一オリジンのリクエストは通常どおり実行され、CORS 許可ヘッダは付きません。`cors` のない endpoint には CORS ヘッダが付かず、拒否されるのは preflight だけです。

危険な組み合わせは宣言時エラーです。CSRF requirement は `cors` と並べられません。生成クライアントは CSRF トークンをクロスオリジンへ送らず、CSRF チェックはクロスサイトのリクエストを拒否するためです。セッション requirement を `cors` と並べる場合は、名前付き origin と `credentials: true` が必要です。そうでなければブラウザはセッション cookie を送らず、すべての呼び出しが `401` になります。セッション cookie は `SameSite=Lax` か `Strict` のみなので、credentials 付きセッション CORS が使えるのはサブドメインのような同一サイト・クロスオリジンの呼び出し元であり、この宣言が cookie 属性を変えることはありません。`webhook` や socket 出力と並ぶ `cors` も拒否されます。`Origin` はブラウザが付けるもので認証ではなく、ブラウザでないクライアントは任意の `Origin` を送れるため、`cors` は必要な場所での auth や CSRF の代替にはなりません。

生成される OpenAPI ドキュメントには `x-kamski-cors` 拡張、各 operation の CORS 応答ヘッダと `403`、そしてそのパスに明示的な `OPTIONS` endpoint がない場合の preflight 用 `options` operation が入ります。生成クライアントは、クロスオリジンで宣言時に `credentials: "include"`、そうでなければ `"omit"` を送ります。同一オリジンの呼び出しはデフォルトの credentials と CSRF ヘッダを保ちます。

## セッション

セッションマネージャは読み取りのたびに走るバージョン検査を宣言できます。`version.of(data)` がセッションに保存されたバージョンを取り出し、`version.current(data, ctx)` がアプリの ctx から現在のバージョンを返し、任意の `version.refresh(data, ctx)` が古くなったセッションデータを再構築するか、`null` を返して失効させます。`refresh` が無ければ、古くなったセッションは次の読み取り時に遅延失効します。検査に ctx が必要なため、バージョン付きマネージャは `readSession(request, ctx)` と `requireSession(request, ctx, redirectTo)` で ctx を必須とし、バージョン宣言のないマネージャは ctx を取りません。セッション requirement は dispatch の ctx をそのまま渡します。

パスキー登録は、生成される登録オプションが要求する `none` attestation 形式で空の attestation statement を持つものだけを受け付けます。`packed` など別の形式で登録された credential は、未検証のまま信頼されるのではなく弾かれます。

## ストアのスコープ

各ストア契約は、状態がどこまで共有されるかを示す `scope` を持ちます。`"process"` は1プロセス内（メモリストア）、`"host"` は1台のマシン上（SQLite ファイル）、`"shared"` はマシン間共有（D1、KV、R2）です。スコープは実装自身が宣言します。`:memory:` の SQLite ストアは `"process"`、ファイル上では `"host"` で、スコープ宣言のないカスタムストアは弾かれます。遅延ストアは `defineDeferredSessionStore(init, { scope: "shared" })` のようにスコープを事前に宣言し、`init` が返すストアも同じスコープを宣言しなければなりません。

遅延値は環境から明示的に bind します。`bindDeferred(env, [deferredStore, deferredSessions])` は列挙された各値を列挙順に bind し、リストから漏れた値は bind されないままになります。空のリスト、`bind(env)` を持たない要素、重複列挙は宣言エラーです。bind が失敗した場合、エラーはその index を名指しし、それより前の要素は bind 済みのままになります。

Cloudflare Workers では isolate ごとに `"process"` ストアのコピーが分かれるため、レート制限のカウンタは分裂し、セッションは isolate 間で見えなくなります。そのため Workers では、レート制限ストア、エンドポイント冪等性ストア、セッションストアが `"process"` を宣言していると、それを使う側を名指しして起動を拒否します。Workers では `"shared"` ストアを使うか、単一の Node プロセスで実行してください。

## サイトの基底URL

`kamski.config.ts` の `site` 宣言は、アプリが配信されるオリジンです。たとえば `https://example.com` と書きます。パス接頭辞の下での配信は未対応のため、`https://example.com/blog` のようにパスを持つ値は宣言時にエラーになります。オリジンだけを宣言してください。サイトマップ、canonical リンク、Open Graph URL、hreflang の代替リンクはこの値から組み立てられ、同じ値がサーバー側のコードにも届きます。`createCtx` は `platform.site` として受け取るので、アプリはそれを ctx に持てます。

```ts
// kamski.config.ts
export default defineConfig({
  site: "https://example.com",
  siteOverrideEnv: "SITE_URL",
  title: "My app",
});

// kamski.server.ts
export function createCtx(platform: ServerPlatform<AppEnv>): Omit<AppCtx, "env"> {
  return { site: platform.site };
}
```

`absoluteSiteUrl(site, path)` はサイト相対パスをオリジンに結合します。パス接頭辞を持つ site の値はここでもエラーになり、site が宣言されていない場合は相対URLを返さず例外を投げるので、再設定リンクや OAuth のリダイレクト URI が黙ってオリジンを失うことはありません。基底URLがリクエストの `Host` ヘッダから組み立てられることはありません。

`siteOverrideEnv` は、設定されているときにサーバー側コード向けに `site` を上書きする環境変数を1つ名指しします。その値もパス接頭辞のないオリジンです。プレビューやステージングのデプロイが、再設定リンクや OAuth のリダイレクト先を自分自身に向けるための仕組みです。サイトマップと canonical リンクは宣言された `site` を使い続けます。

バックエンドを単独で使う場合は、同じ宣言を ctx を組み立てる場所で解決します。`@kamski-js/backend` の `resolveSite({ site, siteOverrideEnv }, env)` がオリジンを返し、`absoluteSiteUrl` が同じ規則でパスを結合します。

## 環境変数とバインディング

環境変数とプラットフォームのバインディングの宣言源は `defineServer` ひとつです。環境変数は `defineEnv`、バインディングは `defineBindings` で宣言し、両方を `defineServer` に渡します。

```ts
// kamski.server.ts
const appEnv = defineEnv({
  APP_NAME: envVar.string({ default: "kamski", expose: "client" }),
  APP_SECRET: envVar.secret({
    developmentDefault: "development-secret-value-that-is-long-enough",
    name: "APP_SECRET",
  }),
});
const appBindings = defineBindings({ DB: binding.d1(), PAGE_CACHE: binding.kv() });

export interface AppCtx {
  bindings: ResolvedBindings<typeof appBindings.shape>;
  env: ResolvedEnv<typeof appEnv.shape>;
  site: string | undefined;
}

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings>,
): Omit<AppCtx, "bindings" | "env"> {
  return { site: platform.site };
}

export default defineServer<AppCtx, typeof appEnv.shape, typeof appBindings.shape>({
  bindings: appBindings,
  createCtx,
  env: appEnv,
});
```

フレームワークはハンドラの実行前に宣言を解決して注入します。`ctx.env` には宣言した変数だけがスキーマで検証・変換済みの値として入り、`ctx.bindings` には宣言したバインディングが種別から生成された型で入り、実行時に存在と形も確認されます。欠落や不正は、値そのものではなくキー名だけを示して起動時に失敗します。`createCtx` は同じ解決済みの値を `platform.env` と `platform.bindings` で受け取り、あわせて `platform.production`、`platform.runtime`、`platform.site` も受け取ります。`env` や `bindings` を自分で返してはいけません。アプリのコードが `process.env` や `import.meta.env` を読むことはなく、生のプラットフォーム env も露出されません。Node と Workers のアダプタがプラットフォーム env を宣言へ bind するのが唯一の入口です。

環境変数は既定で非公開です。ブラウザ側のコードへ届くのは、宣言に `expose: "client"` と明示した場合だけで（secret は公開できません）、読み口は生成された `#kamski/env` アクセサだけです。コンポーネント内ではサーバー描画と hydration が一致する `useClientEnv()` を、ブラウザのイベントハンドラでは `clientEnv` を使います。非公開キーや未宣言キーをアクセサから読むことと、ビルドで検査できない computed アクセスはビルドエラーです。

バインディングは文字列ではなくプラットフォームのオブジェクトなので、環境変数とは分けて宣言します。宣言から `wrangler.jsonc` のバインディング一覧が生成され、同じバインディングを `kamski.config.ts` の `cloudflare` にも書くとビルドエラーです。環境変数の値を wrangler の `vars` へ生成することはありません。値はデプロイ時に入れます（secret は `wrangler secret put`、通常の変数はダッシュボードか `wrangler deploy --var`）。値がリポジトリに入ることはありません。Workers では宣言したバインディングがすべて存在しなければなりません。Node とテストでは、呼び出し側が渡さない限りバインディングは提供されず、型は宣言した種別のままでも `ctx.bindings` の各項目は実行時に `undefined` です。Node でバインディングが必要なコードは、ストアの Node variant を宣言してください。

## アプリ全体をプロセス内でテストする

生成モジュール `#kamski/testing` の `createTestApp` は、本番エントリと同じアプリ宣言から、ポートを開かずにアプリを構築します。

```ts
import { createTestApp } from "#kamski/testing";

const app = await createTestApp({
  clientIp: "203.0.113.10",
  env: { NODE_ENV: "test" },
});
const page = await app.request("/login");
await app.client.request("POST /api/login", {
  body: { email: "admin@console.example", password: "harbor-light" },
});
const me = await app.client.request("GET /api/me");
```

`app.request(...)` は本番と同じ dispatch を通ります。ページ、ミドルウェア、エンドポイント、public ディレクトリの静的ファイル、page cache が対象です。`app.client` は生成クライアントを in-memory transport に接続したもので、直列化、ヘッダ、cookie、CSRF、Server-Sent Events、socket は HTTP と同じ形を通ります。cookie jar が呼び出し間のセッションを引き継ぎます（`app.cookieValue(name)`、`app.setCookie(...)`、`app.clearCookies()`）。`app.ctx` と `app.clientEnv` は解決済みの宣言を表し、`app.drainAfter()` と `app.drainJobs()` は背景作業を待ちます。

インスタンスごとに `env` と `bindings` のオプションから platform を解決するので、依存の差し替えは別の合成ルートの宣言か、env とバインディングの差し替えで行います。テスト専用のバイパスはありません。page cache はインスタンスごとのキープレフィックスで隔離され、`now` でキャッシュ期限を決める時刻を注入できます。インスタンスはアプリモジュールの状態を共有するので、同一プロセスで並行実行せず、通常のテストランナーの隔離で順次実行してください。

この層は、ブラウザ E2E、実ネットワークや実ソケットの挙動、Cloudflare や Node の adapter 自体、`_redirects` の解釈のようなホスト側の挙動、public ディレクトリ以外のビルド済み asset ファイルを通しません。宣言された共有ストアと渡したバインディングは、インスタンスをまたいで状態を保持します。

## ページネーション

`paginate(items, { page, perPage })` はメモリ上のリストから1ページ分を切り取ります。ページの load では `@kamski-js/frontend` から、エンドポイントのハンドラでは `@kamski-js/backend` から、共有モジュールでは `@kamski-js/core` から import します。戻り値は `Paginated<T>`、すなわち `{ items, page, perPage, total, totalPages }` です。並び順は呼び出し側の責任です。先に絞り込みと並べ替えをしてください。`paginate` は入力を並べ替えず、変更もしません。

エンドポイントは同じ契約を `@kamski-js/backend` の3つの部品で宣言します。`paginationQuery({ defaultPerPage, maxPerPage })` が型変換付きの `page` と `perPage` フィールドをクエリスキーマへ展開し、`paginatedOutput(itemSchema)` が応答の形を宣言し、`paginateQuery(items, input.query, { defaultPerPage, maxPerPage })` が宣言した既定値を適用します（省略時は1ページ20件、最大100件）。

```ts
import { paginateQuery, paginatedOutput, paginationQuery } from "@kamski-js/backend";

input: { query: v.object({ ...paginationQuery({ defaultPerPage: 20, maxPerPage: 50 }) }) },
output: paginatedOutput(recordOutput),
return paginateQuery(filtered, input.query, { defaultPerPage: 20, maxPerPage: 50 });
```

`page` と `perPage` は正の整数で、それ以外は例外を投げます。`totalPages` は `total` を `perPage` で割って切り上げた値なので、空のリストは `totalPages: 0` を報告します。末尾より先のページは空の `items` を返し、要求された `page` と実際の `total`、`totalPages` を報告します。`paginate` 自体は丸めも例外も行いません。空のリストを「1ページ中1ページ目」と表示するページは、表示する数だけを自分で下限1にします。

末尾より先のページをどう扱うかは transport が決めます。静的ページは存在するページだけを列挙するので、末尾より先では load が `notFound()` を返します。1ページ目が index ルートのときは、`extraPageNumbers(totalPages)` が残りのページ番号、2から `totalPages` までを `getStaticPaths` 用に列挙し、ページが最大で1つしかないときは何も列挙しません。

```ts
import { extraPageNumbers } from "@kamski-js/frontend";

getStaticPaths() {
  return extraPageNumbers(totalPages).map((page) => ({ params: { page: String(page) } }));
}
```

サーバーレンダリングのページは扱いを自分の load で宣言します。最終ページに丸める、`notFound()` を返す、空のページを描画する、のいずれかです。エンドポイントは `page` と `perPage` を入力スキーマで検証し、形式の正しい末尾より先のページは空の切片と `total`、`totalPages` を返します。store やデータベースに裏付けられたリストは総数を数え、切片を取得し、同じ `Paginated<T>` の形を組み立てます。リンクやボタンは `page` と `totalPages` から組み立てるアプリ側のマークアップです。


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

`hash(password)` は毎回新しいランダム salt で `pbkdf2-sha256$<iterations>$<salt>$<hash>` を保存します。`verify(password, stored)` はパラメータを保存文字列から読み戻すので、宣言を変えた後も古いハッシュは検証でき、壊れた保存値は `false` を返します。`verifyDummy(password)` は同じ導出を行って常に `false` を返し、実在しないアカウントの経路で使います。`needsRehash(stored)` は保存ハッシュが宣言より弱いかどうか（`transport: "workers"` では Workers 上限超過も含む）を返します。ログインで `verify` が成功した後、`true` なら再ハッシュして保存し直してください。宣言より強いハッシュを弱めることはありません（上限を超えるハッシュを Workers transport の範囲に戻す場合を除く）。

反復回数のデフォルトは 100,000 で、Cloudflare Workers の PBKDF2 上限（`WORKERS_PBKDF2_MAX_ITERATIONS`）でもあります。これは OWASP Password Storage Cheat Sheet が PBKDF2-HMAC-SHA256 に推奨する 600,000 回の6分の1であり、Workers デプロイではこのハッシャーで推奨ワークファクタに届きません。`transport: "workers"` は上限を超える反復回数を宣言時に弾き、その宣言で上限を超える保存ハッシュを検証すると、上限と直し方を名指しする例外になります。100,000 を超える宣言には、このアプリを Workers で動かさないという宣言である `transport: "node"` が必要で、transport を名指ししないまま上限を超えることは宣言エラーです。実行環境がそれでも `NotSupportedError` で導出を拒否した場合は、反復回数と Workers の上限を名指しして投げ直します。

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

どちらのヘルパーも、宣言されたレート制限を少なくとも1つ必須とします。リクエスト側はリクエスト数を数え、キーはカスタムキーが宣言されていなければ trim して小文字化したメールアドレスです。確認側は失敗数を数え、成功でウィンドウをリセットし、トークンをキー関数に渡しません。リクエスト側は既知・未知・不正な形式のメールアドレスのいずれにも `{ ok: true }` と答え、メールが作られるのは既知のアカウントだけです。`site(ctx)` が基底URLを返さない場合、すべてのリクエストはアカウント検索の前に拒否されます。確認側は未知・期限切れ・置き換え済み・再利用のトークンのいずれにも同じ `400 { error: "invalid_token" }` を返します。パスワードポリシーはアプリが `passwordPolicy` として宣言し、フレームワークが入力スキーマで強制するので、拒否されたパスワードでトークンが消費されることはありません。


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

`verifyCurrentPassword` は、現在のパスワードが一致しない場合は `null` を返し、一致する場合は変更時にまだ存在しなければならない保存済みハッシュを名指しします。credential 行がまだ無い場合は `expectedPasswordHash` として `null` を返すので、パスワードが credential テーブルの外にあるアカウントは最初の変更でその行を実体化します。store 契約は `atomicity: "transactional"` の下の `changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically` です。1つのトランザクションで、期待するハッシュを確認し、新しいハッシュを書き、credential epoch を増やし、未使用の再設定トークンを無効化します。現在のパスワードが一致しない場合と、途中で credential が変わった場合は、同じ `400 { error: "invalid_current_password" }` を返します。レート制限は必須で、失敗数を数え、成功でリセットし、別のキーが宣言されていなければセッションをキーとします。epoch の増加により他のセッションはサインアウトされます。現在のセッションが残るのは、上記のように `onChanged` が新しい epoch へ移した場合だけです。登録とメール確認はアプリ側のコードのままであり、作成されたアカウントが行き着く先が credential テーブルです。

store 契約は要求する原子性を名前で明示します。パスワード再設定 store は `atomicity: "transactional"` を宣言し、`issueReplacingPreviousAndEnqueueingMailAtomically` と `redeemClaimingTokenUpdatingPasswordAndEpochAtomically` を提供します。これらを原子的にできない store は、単一プロセスのメモリ store を含め拒否されます。発行は、以前のトークンの無効化、新しいトークンの記録、メール outbox への挿入を1つのトランザクションで行います。引き換えは、トークンの claim、他のトークンの無効化、新しいパスワードハッシュの書き込み、credential epoch の増加を1つのトランザクションで行うので、勝つのはちょうど1つだけです。トークンはプラットフォームの CSPRNG による32バイトで、単回使用・期限付きであり、保存されるのは SHA-256 ハッシュだけです。credential テーブルはアプリのもので、store 宣言はそのテーブル名と、ユーザーID・パスワードハッシュ・epoch の各カラム、そして最初の再設定前の epoch を名指しします。

メール outbox は再設定を除いた同じ契約です。`insertIfAbsent` は呼び出し側が選んだ冪等キーの下にメッセージを記録し、同じキーの再挿入では既存のエントリが返ります。メールの原因となった業務更新と同一トランザクションで outbox 行を挿入することが要点です。両方がコミットされるか、どちらもされず、配送は後から relay が行います。store は `atomicity: "transactional"` か `"single-process"` を宣言します（メモリ store は単一プロセスのもの）。原子的に claim できない store は拒否されます。メッセージは必須のテキスト `body` を持ち、代替として `html` を添えられます。`multipart/alternative` と同じ形で、送信者は両方を受け取り、どちらか一方から他方が生成されることはなく、html だけのメールは受け付けません。再設定エンドポイントの `mail` 宣言も同じ組を返します。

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

relay は期限の来たエントリをリースの下で claim し、結果を記録できるのはリース保持者だけです。失敗した試行は `backoffBaseMs` を試行ごとに倍にして待ち、`backoffMaxMs` で頭打ちになります。試行予算を使い切ると dead letter になり、本文が保存されている間は同じ冪等キーで再投入できます。配送は at-least-once なので、送信者はメッセージと一緒に冪等キーを受け取ります。重複排除できるメールプロバイダにはキーを渡してください。`bodyRetention` は保存本文の扱いを宣言します。`"clear-on-terminal"` は送信・dead・キャンセル時に消し、`"clear-on-sent"` は dead letter とキャンセルでは残し、`"retain"` は常に残します。秘密を含むメールは `"clear-on-terminal"` を宣言してください。relay ガードは、後の変更で置き換えられたメールを送信せずキャンセルできます。

テーブルスキーマに合わない期限到来行は、`claimDue` が識別エラーを `last_error` に記録して dead letter として隔離します。relay は claim の残りを配送してから、隔離した各行を名指しするエラーを投げるので、1つの毒行が後のメールを止めることはありません。壊れた行自体を読むと、直すか削除するまで例外が投げられます。

SQLite と D1 の実装は `@kamski-js/stores/sqlite` と `@kamski-js/stores/d1` に、`createSqliteMailOutboxStore`、`createSqlitePasswordResetStore`、`createSqlitePasswordChangeStore`、`createD1MailOutboxStore`、`createD1PasswordResetStore`、`createD1PasswordChangeStore` として用意されています。SQLite ストアは `path` か、`createSqliteDriver(db, scope)` の共有 `driver` を取ります。scope は、ラップしたデータベースがメモリ（`"process"`）かこのマシンのファイル（`"host"`）かを宣言するので、outbox、再設定トークン、アプリの credential テーブルを1つのデータベースファイルと1つのトランザクションに置けます。D1 では各原子操作が1つの `batch` で、isolate をまたいで単一トランザクションとして実行されます。フレームワークのテーブルは `kamski_mail_outbox` と `kamski_password_reset_tokens` で、無ければ作成されます。

## バックグラウンドジョブ

各ジョブはペイロードスキーマとハンドラを宣言します。ペイロードの無いジョブは `v.null()` を宣言し、どの transport でもペイロードは `null` です。スキーマは回線上のペイロード自体を表すので、`v.coerce` のような変換スキーマは拒否されます。ペイロードは投入時、スケジュール宣言時、ハンドラ実行前に検証されます。実行時に検証に失敗したペイロードは再試行されず、dead letter へ行き、`onError` で報告されます。ペイロードは両 transport で 131072 バイトのメッセージ上限の中で JSON としてキューを渡るので、null、真偽値、有限の数値、文字列、配列、それらからなる素のオブジェクトのいずれかです。クラスインスタンス、`Date`、`Map`、ファイル値、循環参照、`undefined` フィールドは投入時に拒否されます。代わりに識別子を渡し、ハンドラでデータを読み込んでください。投入時にペイロードはスナップショットされ、スケジュールのペイロードは宣言時にスナップショットされて凍結されるので、後の変更がハンドラや後の発生に届くことはありません。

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

フレームワークがキューを所有します。`queue` 宣言はランタイムごとに transport を名指しします。`concurrency`、`maxPending`、`deadLetterRetainMs` の上限を持つ `"memory"`、キューの `binding` 名と consumer の `batchSize`、`batchTimeoutMs`、`maxConcurrency`、`deadLetterQueue` 設定を持つ `"cloudflare"`、または `{ binding, ctx, env, jobs }` を受け取ってキューを返す `producer` ファクトリを持つ `"custom"` です。既定値は Node ではメモリキュー、Workers では Cloudflare binding `"JOBS"` なので、binding 名の宣言場所はちょうど1つです。`kamski.config.ts` の `cloudflare.queueBindings` は consumer の無い producer 専用 binding を宣言します。そこにジョブの binding を繰り返すと build エラーになります。ジョブの binding はフレームワークがプラットフォームの env から自ら供給するので、`defineBindings` には宣言しません。custom producer はその binding を別に受け取り、その `env` には宣言した env 変数と binding だけが入ります。

build はジョブ宣言から producer binding と consumer を生成します。`max_retries` は宣言された `maxAttempts` の最大値から1を引いたもので、dead letter queue の既定値は `<queue>-dlq` です（`deadLetterQueue: false` の宣言で省略されます）。consumer は、最終的な失敗を ack する前に、元のメッセージ本文をそのまま生成された `<binding>_DLQ` binding へ送ります。その送信が失敗した場合は代わりにメッセージが再試行され、送信後のクラッシュでは同じ `id` の複製が残ることがあります。エラーは envelope の `id` で対応付けて `onError` で報告されます。メモリ transport の `deadLetterRetainMs` は dead letter 本文の保持期間を 60000 から 1209600000 ミリ秒で宣言し、既定値は 345600000（4日）です。Cloudflare キューの保持はキュー側の設定です。本文がその期間保持されるため、秘密を含むペイロードは、ハンドラが読み込む識別子の背後か、Cloudflare では `deadLetterQueue: false`、メモリ transport では短い `deadLetterRetainMs` の背後に置いてください。`*.workers.ts` バリアントがジョブ宣言モジュールを置き換える場合、トリガーと consumer 設定は workers バンドルから読まれます。

生成されるエントリは、`createCtx` が返った後にキューを ctx の `jobQueue` フィールドへ入れます。`createCtx` から返すとエラーです。ハンドラは同じ ctx（`JobQueueCtx<BaseCtx, Payloads>`）を受け取り、`ctx.jobQueue`（`enqueue` と `delayPolicy` のみ）で後続ジョブを投入できます。遅延ポリシーはキューごとに宣言します。メモリは 2147483647 までの正確なミリ秒、Cloudflare は秒へ切り上げて最大 43200000 までを受け付け、結果は `effectiveDelayMs` を報告します。Node のシャットダウンではメモリキューが `drainTimeoutMs` の中で drain し、残ったジョブはプロセスと一緒に破棄されます。

`createQueueProducer(binding, jobs)` と `createMemoryJobQueue({ ctx, jobs })` は、バックエンド単独利用とカスタム producer のためのものです。カスタム producer は `JobProducer` を返し、すべてのランタイムフックを明示的に宣言します。`deadLetters`、`drain`、`enqueueOccurrence`、`pendingCount` はそれぞれ関数か `null`（送信専用の明示的な選択）で、`enqueue` と `delayPolicy` を伴います。フックの省略や未知フィールドの追加は起動エラーです。`wrapJobProducer(producer, { enqueue, delayPolicy })` は既存 producer の全フックを委譲し、その2つだけを上書きできます。`enqueueOccurrence: null` を宣言すると、スケジュール発生は通常の投入にフォールバックします（`scheduleId: null`、`scheduledAt: null`）。プロセス内の overlap チェックは失われ、重複排除は `dedupeStore` の claim だけが担います。

スケジュールは `defineJobs` の `schedules` に一度だけ、必須の `timeZone: "UTC"` とともに宣言します。cron は常に UTC で実行されるため、現地時刻は宣言の中で UTC に変換します。build はスケジュールから Cloudflare cron トリガーを生成します。`kamski.config.ts` の `cloudflare.crons` 宣言は拒否されます。方言は数値のみの5フィールド（分、時、日、月、曜日。0と7はどちらも日曜）で、各フィールドは `*`、カンマリスト、範囲、ステップ `*/n` または `a-b/n` を取ります。名前、`@daily` のような別名、`L`/`W`/`#`/`?` 拡張、範囲の無いステップ `2/5` は宣言エラーです。両方の日フィールドが制限されている場合（綴りによらず全日を覆わない場合）、どちらか一方に一致すればその日は一致します。build はそのようなスケジュールに Cloudflare トリガーを2つ生成し、両方に一致する日は一方だけがジョブを実行するので、`dedupeStore` の有無によらずちょうど1回発火します。

cron の発火は occurrence で、スケジュール同一性（宣言された `id`、既定では `<job>:<cron>`。重複は宣言エラー）と予定時刻で識別されます。既定では通常の作業と同じキューへ投入されるので `maxAttempts` と `retryDelayMs` が適用され、ハンドラは `job.scheduleId` と `job.scheduledAt` を見ます。`delivery: "direct"` は代わりに tick の中でハンドラを実行します。direct スケジュールのジョブが 1 以外の `maxAttempts` や `retryDelayMs` を宣言すると宣言エラーです。`overlap: "skip"` は、前の occurrence が保留中または実行中の間、新しい occurrence を破棄します（既定は `"allow"`）。Node では `catchUp: "latest"` が起動時に直近の逃した occurrence を1回発火し、既定の `"skip"` は破棄します。Cloudflare に catch-up はありません。同じ occurrence が2回実行されることはありません。共有 `dedupeStore` があれば重複排除と overlap スキップはプロセスをまたいで成り立ち、無ければ各プロセスが自身の occurrence を発火するのでハンドラは冪等でなければならず、Cloudflare では isolate をまたぐ overlap スキップは保証されません。

`id` は相関IDにすぎません。重複してよく、重複排除はしません。重複排除はジョブごとに `idempotency` として宣言し、そのようなジョブの投入には `idempotencyKey` が必須です。冪等性を宣言していないジョブへキーを渡すと拒否されます。冪等ジョブのスケジュール発生では、occurrence 同一性が自動でキーとして渡されます。宣言は方針全体を述べます。`scope` は、同じキーが異なるジョブで別物なら `"job"`、ジョブ間で共有されるなら `"queue"` です。`retainPendingMs` はジョブが保留中・実行中・再試行待ちの間 claim を保持する期間、`retainCompletedMs` は成功後の保持期間で、`0` は完了時に解放します。dead letter になったジョブはキーを直ちに解放します。`onPayloadMismatch` は、異なるペイロードで再利用されたキーの扱いを決めます。`"reject"` は投入を拒否し、`"duplicate"` は破棄します。結果は判別可能です。`{ kind: "enqueued", id, effectiveDelayMs }` か、元のジョブの id を運ぶ `{ kind: "duplicate", id, idempotencyKey }` です。

Cloudflare Queues には冪等性の原始機能が無いため、冪等性を宣言するジョブの producer や consumer は `defineJobs` 宣言に `dedupeStore` を必須とし、無ければ起動を拒否します。`@kamski-js/stores/d1` の `createD1JobDedupeStore` が Workers 用の永続ストアで、通常は `defineDeferredJobDedupeStore` で環境からバインドします。`createMemoryJobDedupeStore` はテストと単一プロセス用です。メモリキューはキューインスタンスの中で重複排除します。重複排除は投入側だけであり、exactly-once 実行にはなりません。リースは遅延ジョブの実行前に切れることがあり、キューはメッセージを再配送することがあるため、ハンドラ自体が冪等でなければなりません。ハンドラはその基盤として `job.idempotencyKey` を受け取ります。

テストでは `@kamski-js/backend/testing` または `@kamski-js/frontend/testing` の `createJobsHarness({ jobs, createCtx })` を使います。`ctx.jobQueue` にメモリキューを入れ、`{ ctx, queue, drain, deadLetters, pendingCount, fireSchedule, fireCron }` を返します。宣言された Node transport が `"memory"` でない場合、キューの選択が必須です。分離されたメモリキューの `queue: "memory"` か、宣言された producer を本番ランタイムで実行する `queue: "declared"`（`runtime` と `env` で transport と binding を選択）です。declared モードでは、producer が `null` と宣言したフックは例外を投げます。`fireSchedule(id, scheduledAt)` と `fireCron(cron, scheduledAt)` は、重複排除と overlap 方針を含め、本番と同じ経路で occurrence を発火します。

## 応答の後

応答の後の作業は、呼び出し自体で耐久性を宣言します。`ctx.afterBestEffort(fn)` はベストエフォートです。フレームワークは応答が生成された後に `fn` を実行し、Workers では `waitUntil` に登録し、Node では追跡してシャットダウン時に lifecycle の `drainTimeoutMs` の範囲で drain します。プロセスや isolate が死ねば失われることがあるため、必ず起きなければならない作業はジョブです。応答前に `await ctx.jobQueue.enqueue(...)` します。`ctx.after` は無く、ベストエフォート呼び出しに耐久フラグもありません。この2つの形が宣言です。

リクエストスコープのフィールドは、アプリ ctx 型の中で `JobQueueCtx` の隣に置く `RequestCtx<BaseCtx>` から来ます。`createCtx` はそれらを含まない基底 ctx を返し、基底 ctx にフィールド名のいずれかを宣言するとエラーです。エンドポイントハンドラ、ページの `load`、ジョブハンドラがスコープ付き ctx を受け取ります。タスクを登録できない transport は、浮かせる代わりに呼び出しを拒否します。Workers では生成された `fetch` が実行コンテキストを受け取って渡し、手書きの entry は `execution` を `dispatchRequest` やランタイムハンドラへ渡し、静的生成には後で実行する応答がありません。タスク内の失敗が応答を変えることはありません。失敗は `onAfterError` dispatch hook へ行き、`defineObservability` がそれを `http.after.failed` ログレコードと `http_after_errors_total` カウンタに変えます。受け取る hook が無ければプロセスログへ行きます。テストでは `drainAfterBestEffort(timeoutMs)` かテストクライアントの `drainAfter()` で追跡中のタスクを drain します。

## 観測

`defineObservability({ logger, metrics, tracer })` が sink を宣言します。任意の部分集合でよく、sink は ctx の関数でも構いません。リクエストのログ・メトリクス・span は、宣言された route pattern を `route` ラベルとして持ち、どの route も引き受けないリクエストは `unmatched` になります。併せて `method`、`status`、`transport` 名（`fetch`、`form`、`page`、`static`、`health`、`socket`、`job`）を持ちます。入口の `traceparent` は検証されます。有効なら trace を継続し、不正なら捨てて新しい trace を開始し、リクエスト span に `traceparentInvalid` を残します。リクエスト span が `http.middleware`、`http.handler`、`http.after`、`job.enqueue` span の親になり、ジョブ実行は enqueue の trace を `job.run` として継続します。

ハンドラ、ページの `load`、ジョブハンドラはスコープ付き ctx からログと trace を出します。`ctx.log(level, event, fields)` と `ctx.span(name, attributes?, run)` は kamski 自前の契約で、ctx に OpenTelemetry の型は入りません。ログには `traceId`、`spanId`、`requestId`、`route` が自動で付き、秘匿項目名は snapshot のヘッダやクエリキーと同じ規則でマスクされます。伝播の出口はジョブ payload と `ctx.fetch` だけです。`ctx.fetch` は外向きリクエストに `traceparent` を付けます。入口の `baggage` は伝播せず、global `fetch` は書き換えず、exporter も同梱しません。span は tracer sink が任意のシステムへ橋渡しします。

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

prepare プラグインは宣言順に直列に、アプリの走査前に、毎回の build で実行されます。各プラグインの実行後、宣言された出力（アプリルート内の相対パス、プラグインごとに相異なる）がすべて存在しなければなりません。dev では、入力 glob（`*`、`?`、セグメント全体としての `**`）、モジュール、設定の変更時や、出力が無いときにも再実行されます。`requiredAssets` は、生成アセットが `public/` に存在して空でないことを宣言します。prepare プラグインが無ければ存在確認だけなので、ファイルを新しく保つのは prepare 宣言です。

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

`"build"` コレクションはビルド時にだけ埋め込まれ、サーバーと Workers のバンドルには入りません。リクエスト時に読むと、dev でも本番でも、宣言を名指しするエラーで失敗します。`"server"` コレクションはリクエスト時のアクセスのためにサーバーバンドルへ埋め込まれます。宣言が決定のすべてであり、モジュールグラフから推論されることはありません。

エントリは生成モジュール `#kamski/content`（`getCollection`、`getEntry`、`resolveReference`、`searchCollection`）を通して読みます。このモジュールは提供する全エントリを埋め込むためブラウザモジュールではなく、アイランドやブラウザ描画ページから import すると build が失敗します。アイランドはページ props かエンドポイント（`#kamski/client`）を通してエントリを受け取ります。型だけの import は引き続き使えます。

Markdown エントリは `body` を一度だけ保存します。`html` は初回アクセス時に描画されてキャッシュされ、宣言された検索フィールドは保存された本文を検索します。`"server"` Markdown コレクションはレンダラをサーバーバンドルに入れ、`"build"` コレクションはエントリもレンダラもデプロイされるバンドルに入れません。Markdown は作者を信頼するコンテンツです。コレクションは `trust: "author"`、ページは frontmatter で `trust: author` を宣言します。ユーザーが書いた Markdown の描画は対象外です。レンダラの限定的な HTML 除去はサニタイザの保証にはならないため、専用サニタイザを前段に置くか、投稿をテキストとして描画してください。

コンポーネントは静的ディレクティブで Markdown に埋め込みます。`kamski.markdown.ts`（config の `markdownFile`）で `defineDirectives` を使い、名前ごとにコンポーネント、`v.object` の props スキーマ、`escape: "text"` を宣言します。コンテナディレクティブ `:::callout{kind="note" title="Hi"}` は子要素を Markdown として描画し、`childrenHtml` としてコンポーネントへ渡します。リーフ `::divider{label="x"}` には子要素がありません。props の値は文字列なので、変換・必須・既定値は `v.coerce` を含むスキーマの語彙が決めます。未知の名前、未宣言の prop、スキーマに合わない props は、コレクション本文でも Markdown ページでもビルドエラーになります。フォールバック HTML はなく、`::island` はディレクティブではありません。アイランドはページコンポーネントから埋め込みます。props の文字列は HTML ではなくテキストです。コンポーネントがテキストや属性値として描画し、そこでエスケープされます。インラインディレクティブと MDX は対象外で、`.mdx` ページはビルドエラーになります。

埋め込まれるコンテンツは、全ロケールを通してエントリ数と大きさに比例して増えます。build は、`"server"` コレクションが 512 KiB を超えるコンテンツを埋め込むとき（最大のコレクションを名指しします）と、サーバーまたは Workers バンドルが 1 MiB を超えるときに、ノートで警告します。`kamski analyze` はクライアントバンドルをファイルごとに、サーバー、Workers、生成コンテンツの大きさと一緒に報告します。ビルド時だけ読むコレクションは規模によらず `"build"` に置いてください。`"server"` コレクションは上限のある集合に対するリクエスト時検索や参照に適し、それを超えたコレクションはエンドポイントの背後のストアやデータベースに置くべきです。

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

画像が複数ある場合、変換は最大8つのワーカースレッドで並行実行されます。画像が1つだけの場合はメインスレッドで変換されます。変換器モジュールはワーカーごとに import されるため、状態はワーカーごとに保持し、メインスレッド専用 API や単一インスタンス前提のシングルトンを避け、決定的にしてください。同じ入力にはどのスレッドでも同じ出力で、タイムスタンプや乱数を含みません。ワーカーで読み込めないモジュールは、`images.transformer` を名指しして build を失敗させます。

生成されたバリアントは、アプリに `node_modules` がある場合、`node_modules/.cache/kamski/images` にキャッシュされます。キャッシュキーは元画像、宣言された幅・形式・品質、そして変換器を対象とします。カスタム変換器については、そのモジュールと相対 import で到達する全ファイルのハッシュを含むため、それらの編集でバリアントが再生成されます。相対 import はファイルへ解決できなければならず、動的 import は文字列リテラルの指定子を使わなければなりません。裸の指定子は名前だけで記録されるため、変換器が import するパッケージを更新した後はキャッシュディレクトリを消してください。

画像は `images/` へ置く代わりに remote として宣言できます。`images.remote` が画像パスを https URL へ対応付けます（例：`images: { remote: { "cover.png": "https://example.com/cover.png" } }`）。ビルドはその URL を取得し、ローカル画像と同じバリアントとマニフェストエントリを生成します。URL は https で、認証情報やフラグメントを含んではならず、ローカル画像と同じ名前の remote 宣言はエラーです。取得の失敗、https からのリダイレクト、空または上限を超える応答は、宣言した画像を名指すエラーでビルドを失敗させます。キャッシュキーは取得したバイト列をハッシュするため、上流のバイト列が変われば次のビルドでバリアントが再生成されます。

## スタイル

ページ、レイアウト、アイランドから import される CSS は、CSS Modules を含め、1つのスタイルシートに集められて全ドキュメントからリンクされます。サーバーバンドルの CSS が先、クライアントバンドルの CSS が後で、build でも dev でも同じ順序です。空のファイルと、全体が前のファイルの繰り返しであるファイルは落とされます。ページとアイランドの両方から import されるルールは2回現れ、その間のサーバー専用ルールとのカスケードの同点ではクライアント側のコピーが勝ちます。`public/` へ生成されるスタイルシートは、アプリ自身が置く別のリンクです。これらの方法を使うアプリは、自身のマークアップにインライン `style` 属性が無ければ、`csp.directives` に厳格な `style-src 'self'` を `'unsafe-inline'` 無しで宣言できます。vanilla-extract や StyleX のように Vite 経由でスタイルを変換するツールは、`kamski.config.ts` で Vite プラグインとして宣言します。Tailwind CSS や Panda CSS のように外部でスタイルシートを生成するツールは [prepare プラグイン](#プラグイン)として宣言します。生成器は `public/` へ書き、`requiredAssets` がそのファイルの存在を宣言します。

## コマンドライン

`kamski build` は件数、バンドルサイズ、グループ化された build ノートを出力します。`--verbose` は書き込まれた全ファイル、エンドポイント、スキップされたルートを列挙し、`--json` はスクリプトや CI 向けに機械可読レポート（`version: 1`）だけを出力します。`kamski analyze` はバンドルと生成コンテンツの大きさを報告し、`--budget` でクライアント gzip 予算を強制できます。

## 例

[`dogfooding/`](dogfooding/) ディレクトリには動作するサンプルアプリケーションがあります。二言語の記事サイト、商品カタログ、ショップ、ライブボード、写真投稿アプリ、管理コンソール、図書館、コミュニティホールの予約アプリに加え、Hono、Astro、Tailwind CSS、vanilla-extract と組み合わせた CSS Modules、Panda CSS、StyleX、外部 OpenAPI 型生成と組み合わせた相互運用アプリケーションです。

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
