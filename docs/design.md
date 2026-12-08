# kamski 設計メモ

kamski は小さなフルスタック Web フレームワークである。JSX（Preact）コンポーネントでページを書き、描画はページごとに SSG（ビルド時に描く）と SSR（リクエストごとに描く）の2モードから選ぶ。API はバックエンドのエンドポイント宣言が担い、JavaScript は island のためだけに配信する。

設計は、個々の決定をその都度検討し、先行するフレームワークが良い答えを持っているところからは、その旨を明記して借りる、という進め方で作ってきた。出力モデル（island とデフォルトでゼロ JS）は Astro から、ファイル規約は Fresh から、「コンパイラによる暗黙の変換なし」の徹底は mizchi/sol（と前身の luna）から借りている。UI の反応性は Preact（仮想 DOM）を採り、Luna の fine-grained reactivity は習う範囲外とした。

この文書は現在の設計の要点を整理したものである。振る舞いと契約の詳細はテストが正本であり、ここにはテストで表現できない判断と理由を置く。

## ルーティングとルートモジュール

### ファイル規約

- ルートは `routes/` 配下のファイルで決まる（Fresh 流）。パターンの綴りは `[name]`（1セグメント）と `[...name]`（残り全部）。`index` ファイルはディレクトリそのものを指す。末尾スラッシュは区別しない。
- 特殊ファイル：`_app`（文書シェル）、`_404`（404 ページ、`dist/404.html` として出力）、`_layout`、`_middleware`（routes/ 直下のものだけが対象。入れ子は未対応）。
- API はバックエンドのエンドポイント宣言（`endpoints/`、後述）が担い、ページ側に api ルートは持たない。`routes/api/` のファイルが残っていたら、移行先を案内するエラーでビルドを止める。
- `.md` ファイルもページになる（Markdown ページ）。同名のコンポーネントページと衝突したらビルドエラーにする。`api/` 配下と `_` で始まる `.md` はページとして扱わない。

### ルートモジュールの契約

ルートモジュールはデフォルト export（ページコンポーネント）を1つ持ち、任意で名前付き export を持つ。契約は `RouteModule` / `StaticPath` 型として `src/routing/manifest.ts` に固定されている。フックを名前付き export にする形は、ツリーシェイキング可能で grep しやすく、登録コードも要らないために選んだ。

- `mode` — 描画モードの宣言（`export const mode = "ssg"` または `"ssr"`）。`load` を持つページでは必須であり、宣言がなければビルドエラーになる。フレームワークが書き手の意図を推測しないという原則によるもので、設定に描画モードの既定値は持たせない（バックエンドの `output`／`auth` の宣言必須と同じ考え方）。`load` を持たないページは無印で SSG になる。SSR ページは静的ビルドではスキップして報告し、ランタイムと dev がリクエストごとに load → 描画を行う。`_404` と `_500` は常にビルド時に描かれるページであり、`mode = "ssr"` の宣言はビルドエラーにする。
- `getStaticPaths()` — 動的パターンでは必須。担当はパスの列挙だけで、`{ params }` の配列を返す。データの供給は `load` の担当であり、props を含むエントリは移行を案内するエラーにする。`mode = "ssr"` のページに書かれていたらビルドエラーにする（黙って無視しない）。
- `title` / `meta` — head への関与はこの2つの export で受ける（なければ設定の `title` にフォールバック）。出すタグは固定対応だけ（description、og:title、og:image、og:description）で、自動生成はしない。head への要求が増えた場合は、仕組みではなく export を足す形で拡張する。
- `load` — データ取得の唯一の出所。サーバ側でのみ実行される非同期関数で、`{ params, request, ctx }` を受け取り、直列化可能な props を返す。SSG ページではビルド時に具体パスごとに、SSR ページではリクエストごとに実行される。SSG の load はビルド時に合成リクエスト（`http://localhost`）で実行され、実リクエストのヘッダや Cookie は見えない。ランタイムが `_404` を描くときも load に実リクエストは渡らない（描画はビルド時と同じ経路で行う）。リダイレクトと 404 は `redirect(url, status?)` / `notFound()` の専用の結果値で表す。静的ビルド時に表現できない結果は、黙って通さずスキップして理由を報告する。props に予約キー（`params` / `request` / `kamskiLoadResult`）は使えない。ctx の型は `LoadContext<Ctx>` 等の型引数で付けられる（付けなければ `unknown`）。ページの props 型は `LoadProps<typeof load>` で導ける。
- `cache` — `mode = "ssr"` のページの明示キャッシュ宣言（`{ ttl, tags? }`）。SSG ページに書かれていたらビルドエラーにする（黙って無視しない）。契約は「ランタイム（サーバ層）」の該当項にある。
- `streaming = true` — ストリーミング SSR のオプトイン。契約は「ストリーミング SSR（非同期境界）」の項にある。

ページコンポーネントは `{ ...props, params }` を受け取る同期の純粋な関数でなければならない。データの出所が load の1つであることが、静的ビルドとランタイムで同じ描画になることの根拠である。

### 文書シェルとレイアウト

`_app` と `_layout` はどちらもページを `children` として受ける通常の Preact コンポーネントである。文書（`<!doctype html>` から `</html>` まで）の組み立てはフレームワークが行い、`_app` はその内側のシェルである。`_layout` は置かれたディレクトリ配下の全ページを包み（入れ子はディレクトリ階層そのもの）、ページと同じく `params` を受け取る。layout 独自のデータ取得フックは持たない。layout はページが提供した名前付きスロット（`slots`）とページのデータ（`data`）も受け取る。`_404` にはルートの layout が適用される。

### 名前付きスロット

ページは `<Slot name="...">` で、layout の特定の位置へ渡す断片を提供できる。回収されるのはページが返すツリーの最上位にある Slot だけで、layout が描かなかったスロットの中身は出力されない（Astro の slot と同じ意味論）。同じ名前の Slot が複数あれば出現順に連結する。回収にコンパイラは使わず、フレームワークがページコンポーネントを直接呼んでツリーから取り出すため、ページは props のみで決まる純粋な関数でなければならない。layout がないページでは Slot はその場で children を描く通常のコンポーネントとして振る舞う。

### Markdown ページ

`routes/` の `.md` はページになる（Astro の Markdown ページ）。変換は marked に任せ（GFM はデフォルトで有効）、独自の構文は足さない。frontmatter は検証できる小さな部分集合（スカラと1段だけのマップ）だけを認め、文法の外の書き方は行番号つきのエラーで止める。`title` / `meta` / `mode` はルートモジュールの同名の契約に接続し、frontmatter 全体はモジュールの `data` になる。動的パターンの Markdown ページは未対応でビルドエラーにする。MDX は、コンパイラによる暗黙の変換を持たない方針のため採用しない。

### エンドポイント（バックエンド宣言との統合）

API はバックエンド（`@kamski-js/backend`）の宣言方式に一本化した。エンドポイントはアプリ直下の `endpoints/`（設定 `endpointsDir`）に置き、各ファイルが `endpoint({ method, path, input?, output, auth }, handler)` の宣言を default export する。URL は宣言が持ち、自動 prefix は付けない。宣言の詳細は docs/backend-design.md にある。

- ビルドはエンドポイントを発見し、生成エントリの中でディスパッチ表を組み立てる。ページのパターンと GET／HEAD エンドポイントの宣言パスが重なったら、実行時の優先順位でごまかさずビルドエラーにする。
- 実行時は1つの統合ハンドラが、まずディスパッチ表に一致する要求をエンドポイントへ渡し、一致しなければ統合ランタイム（静的成果物 → 動的ページ → 404）へ進む。宣言パスに一致してメソッドだけが違う場合は、ページへ渡さず API の 404（JSON `{ error: "not_found" }`、405 ではない）を返す。dev も同じ規則で配信する。
- ctx はフロントとバックで共有する。アプリ直下の `kamski.server.ts`（設定 `serverFile`）が `createCtx` を export し、生成エントリが起動後に一度だけ呼んで、エンドポイントと全ページの load に同じ ctx を渡す。無いアプリでは ctx は `{}` である。
- 境界：load・エンドポイント・サーバ設定ファイルはサーバ側のコードであり、ブラウザ用バンドルには混入しない。ブラウザからエンドポイントを呼ぶ境界は HTTP のままである。その上で、宣言から型付きクライアントを生成する：ビルド（と dev）は `.kamski/client.ts` を書き出し、`createClient()` の呼び出しが宣言の input スキーマから入力型を、output から戻り型を受け取る。検証エラーの 400 は `ValidationError`（issues を保持）として型で扱える。
- フォーム送信ヘルパ（`@kamski-js/frontend/client` の `bindForm`）は、型付きクライアントの上に薄く乗る island 専用の部品である。送信→呼び出し→検証エラーの項目別表示までを担い、検証以外の失敗は必須の `onError` へ渡す（握りつぶさない）。
- OpenAPI：設定 `openapi: { title, version, file? }` を有効にすると、ビルド時に宣言とスキーマから OpenAPI 3.1 文書を生成して書き出す（既定 `dist/openapi.json`）。

## island

- island の境界は明示的なコード `defineIsland(component, options?)` であり、JSX ディレクティブやコンパイラ変換ではない（Sol/Luna の「暗黙の変換なし」）。ビルドは `islands/` を走査し、island ごとにクライアントモジュールを生成する。
- **island の同一性はファイル名**（拡張子を除いたもの）である。対応するファイルのない island の SSR はエラーになり、サブディレクトリ違いの同名ファイルはビルドエラーになる。ファイル名は `[A-Za-z][A-Za-z0-9_-]*` に一致しなければならない。
- SSR 時の登録は Preact context のコレクタ経由で、ラッパー要素は `<kamski-island …>`、モジュールの URL が island の同一性になる。island の外側はすべて静的 HTML のままである。
- ハイドレーションのトリガーは Astro の語彙（load / idle / visible / media / only）を `trigger` オプションとして綴り直したもの。既定は `load` で、オプション自体を省略できる。条件を満たすまで island の JS は読み込まれない。
- **island の children は静的コンテンツとして扱う。** props として渡らず、直列化もされない。SSR では island 要素の中に描かれ、クライアントでは loader がその DOM をハイドレーションの突き合わせから外して末尾に戻す。children の中に island を入れ子にすることはできる。名前付き slots は持たない（children 一本）。
- クライアント loader（`@kamski-js/frontend/client` の `mountIslands`）はペイロードを読み、island 自身のモジュールを動的 import してから、トリガーに応じてハイドレーションをスケジュールする。`only` の island はクライアント描画（`render`）、他は `hydrate`。
- island のコードは island ごとに1モジュール（`assets/islands/<名前>.js`）として出力され、実際に使われた分だけが作られる。loader 本体（`assets/client.js`）は island のコードを含まない。名前のレジストリは持たない。

## 直列化

island の props は `serializer.ts` のタグ付き JSON エンコーディングで直列化し、JSON ペイロードの script タグとして文書に埋め込む。`</` をエスケープするので、props が script 要素を抜け出すことはない。

- 直列化できるのは：プリミティブ（bigint と特殊な数 NaN、±Infinity、−0 を含む）、文字列、真偽値、Date、RegExp、素のオブジェクトと配列、Map、Set、内部の値が直列化可能な Preact Signal、そしてそれらの間の共有参照・循環参照（`id`/`ref` レコードで round-trip する）。このリストは Fresh の「直列化可能な props」から来ている。
- 関数、シンボル、クラスインスタンスは `SerializeError` で拒否する。TS 側の鏡像が `Serializable<T>` 型で、型と実行時の両方で同じ境界を守る。
- デコードは `Object.defineProperty` でプロパティを定義するため、`"__proto__"` キーはプロトタイプ汚染ではなく自前プロパティになる。
- 形式を自前で持つのは、Lean のモデル（後述）と対応させるためと、Signal・−0・型付き拒否まで含めた境界を1箇所で管理するためである。

### 深さの上限と Lean

直列化は深さの上限 `maxDepth`（デフォルト512）を持ち、それより深いペイロードを拒否する。これは Lean のモデルから来た形である。素朴な再帰的 decode は Lean の終了性検査に落ち、明示的な fuel を与えて初めてモデルが通る。その制約が TypeScript 側の設計も決めた。証明の正確な範囲は `proofs/README.md` にある。

## ビルドと出力

- CLI コマンドは `kamski build [root]`、`kamski dev [root]`、`kamski start [root]` と `kamski new <name>` の4つ。`new` は最小プロジェクトを生成する（テンプレートはパッケージ内に文字列として持ち、依存のインストールは行わない）。ビルドは設定を読み、routes/ を走査して manifest を作り、生成エントリを Vite でビルドして、SSG ページを描画して静的 HTML を書き出し、SSR ページはスキップして報告する。
- island のないページにはスクリプトを一切出さない。クライアント loader は、実際に island を使ったページがある場合にだけ `assets/client.js` として出力される。「デフォルトでゼロ JS」はテストされる性質である。
- クライアント資産（loader と island）は lib 形式の1回の Vite ビルドで作る。別々のビルドで作ると preact の実体が分かれてハイドレーションが壊れ得たためである。
- サーババンドルでは `@preact/signals` と `@preact/signals-core` を外部として扱い、バンドルへ取り込まない。取り込むと実体が二重になり、island のないアプリの SSR が `Cycle detected` で落ちる（実測で確認した判断）。
- `public/` 配下のファイルはそのまま出力先へコピーする（Astro の規約）。`public/` のファイルが SSR ページと同じパスで配信される場合はビルドエラーにする（静的ファイルがページを黙って覆い隠さないため）。作業ファイルは `.kamski/` に生成され、出力先はデフォルトで `dist/`。
- 型付きルート：ビルドと dev は `.kamski/types.d.ts` を生成し、`RoutePath` / `RouteParamsMap` / `RouteParams<P>` を宣言する。
- 生成エントリに `@ts-nocheck` は付けない。生成コードも型検査の対象であり、検査は利用者プロジェクト側で行う。生成エントリが型検査を通ることは、fixture アプリに対するテストで保証する。

### 画像の最適化（ビルド時）

画像の変換は実行時ではなくビルド時にだけ行う（Astro の Image と同じ判断）。元画像は `images/`（設定 `imagesDir`）に置く。ビルドは対応形式（PNG／JPEG／WebP）を走査し、幅ごとの変種（設定 `images.widths`、既定 320／640／960／1280 のうち元画像より小さいものと元幅。拡大はしない）と WebP 変種を生成して `dist/images/` へ出し、寸法と変種の一覧を生成マニフェスト（`.kamski/images.ts`）に固定する。ページからは `Image` コンポーネントで使い、マニフェストに無い `src` はエラーにする。変換器は差し替え可能な境界（`ImageTransformer`）で、既定実装は WASM コーデック（`@jsquash/*`、optionalDependencies、使う時点で動的 import）であり、ネイティブ依存は持たない。アプリは設定 `images.transformer` で自前の変換器を指せる。

### sitemap と RSS（ビルド時）

どちらも実行時に描く経路は作らず、ビルド時に静的ファイルとして書き出す（public/ の複写より後に書くため、生成物が同名の public ファイルより優先する）。

- sitemap：設定 `site` がある場合だけ `dist/sitemap.xml` を生成する。対象は SSG で描画された具体パスから `/404` と `/500` を除いたもの。
- RSS：フィード宣言は `feeds/`（設定 `feedsDir`）に置き、`feed()` の宣言を default export する。items は load と同じ共有 ctx を受け取る非同期関数である。出力は RSS 2.0。フィード同士で出力パスが重なればビルドエラーにする。dev では再ビルドのたびに items を実行し直し、生成 XML を public より優先して配信する。

### dev サーバ

`kamski dev [root]` は、ビルドと同じ生成エントリ・同じ描画経路を使い、リクエストごとに描画する dev サーバ（デフォルトは 127.0.0.1:5173）。

- 描画はオンデマンドで、エンドポイントも dev で配信する（統合ハンドラと同じ規則）。ビルドに失敗している間は、最後に成功した状態では配信せず、エラーを返す。
- 変更の検出はポーリング（300ms）で行い、検出したら通常のビルドを再実行する。Vite の watch に任せなかったのは、VM やコンテナで inotify が枯渇・不発になる環境では変更を取りこぼすことを実測したためである。成功したら開いているページへ SSE で知らせてフルリロードさせる。ページと layout の反映はこの自動リロードが契約であり、状態保存型のページ HMR は持たない。
- HMR：island のクライアントモジュールだけは、組み込みの Vite dev サーバ（middleware モード）が `@prefresh/vite` 付きで配信し、フルリロードなしに反映される。ただし `useSignal` の値は prefresh の更新で初期値に戻る（素の Vite + prefresh でも同じ挙動）。dev の loader は Vite のモジュールグラフから配信する（ビルド済み loader では preact の実体が分かれて dev でだけハイドレーションが壊れるため）。

## ランタイム（サーバ層）

サーバランタイムは、ビルドが書き出した静的成果物の配信と、SSR ページ・エンドポイントの実行時処理を1つの統合ハンドラで担う層である。

- 核は環境に依存しない fetch ハンドラ（`src/routing/runtime.ts`）である。`Request` を受けて `Response` を返し、Node の API は使わない。描画はビルド／dev と同じ生成エントリを使い、二つ目の描画経路は作らない。リクエストをまたぐ状態はモジュールスコープに持たない。
- アダプタが環境依存（listen、静的ファイルの解決、バインディング）を担う。実装済みは Node（`@kamski-js/frontend/server` の `startServer`）、Cloudflare Workers（`./cloudflare` の `createWorker`）、Bun（`./bun` の `startBunServer`／`createBunHandler`）であり、`kamski start [root]` は Node アダプタの薄い CLI ラッパである。デフォルトは 127.0.0.1:8080 で、dev の 5173 と同じくハードコードする。起動時にビルドを行ってから配信する。サーバ起動関数の名前はパッケージごとに意味が違うため統一しない：バックエンドの `listen` は fetch ハンドラを Node の http に載せるだけの部品であり、フロントエンドの `startServer` 等はビルド込みでアプリを起動する入口である。
- 配信は統合ハンドラの規則である（エンドポイント → 静的成果物 → 動的ページ → 404）。ランタイムが描くのは `mode = "ssr"` のページだけであり、リクエスト時に設定を読んだり routes/ を走査したりしない（ルートの合成は生成エントリに閉じている）。
- ページは GET／HEAD の資源であり、それ以外のメソッドでページのパスへ来た要求には、SSG／SSR のどちらのページでも 404 を返す（dev も同じ規則）。
- エラー：アプリが `routes/_500` を置けば、load やページ描画の例外に対する 500 応答にそのページを使う。_500 自体が失敗するか置かれていなければ最小の 500 に倒し、本文には例外の中身を出さず固定の文言（`internal error`）だけを返す（例外の詳細は観測フックで追える）。dev は開発支援として例外の中身を表示する。
- load ページの明示キャッシュ：`mode = "ssr"` のページは `cache = { ttl（秒）, tags? }` を宣言できる。宣言したページだけが描画結果をメモリに保持し、TTL の間は load を再実行しない。安全側の規則として、Authorization / Cookie ヘッダのある要求では宣言があってもキャッシュを使わず、保存もしない。タグによる無効化は生成エントリが export する `invalidatePageCache(tags)` で行う。
- 観測フック：`kamski.server.ts` は `hooks`（`onRequest` / `onResponse` / `onError`）を export できる。フックは要求と応答のスナップショット（凍結したコピー）を受け取る通知専用であり、戻り値で処理を変える経路はない。フックの例外は握りつぶす（観測が本体を壊さない）。dev では dispatcher 側のフックだけが効く。
- 応答のストリーミング：Node アダプタと dev は、応答本体をストリームのまま書く。ただし最初のチャンクを読むまではヘッダを送らない（本体が即座に失敗した場合に 500 へ倒せる契約を保つため）。

### _middleware

`routes/_middleware`（直下のみ）の default export が middleware になる。契約は Fresh 流で、`(request, next)` を受け取る。`next()` を呼ばずに `Response` を返せば短絡し、`next()` の戻りの `Response` の headers を書き換えて返してもよい。適用範囲はランタイムの動的なページ処理と、どのページにも一致しない場合の 404 であり、静的成果物とエンドポイントには適用しない。dev でも同じ範囲である。middleware からページへ値を渡す仕組みは持たない（データの出所は load の1つのまま）。静的ビルドは `_middleware` を分類するが適用しない。

### アダプタの境界と Cloudflare Workers

Cloudflare Workers アダプタは核（`src/routing/runtime.ts`）には手を入れず、「fetch エントリ＋静的アセット（Workers Assets）」として核へ静的解決を注入する。

- `kamski build` が `.kamski/cloudflare/` に Worker エントリ（`worker.ts`）と wrangler 形式の設定（`wrangler.jsonc`）を生成する。`kamski.config.ts` に項目は足さない。デプロイはフレームワークの仕事ではなく、生成物を wrangler 等で外部から行う。
- Worker エントリは、Vite がビルドしたサーババンドル（`.kamski/server/entry-server.js`）を取り込む（Node アダプタが読み込むのと同じ成果物であり、描画経路は1つのまま）。静的解決は Workers Assets バインディング（`env.ASSETS.fetch`）越しに行う。生成する wrangler 設定は `run_worker_first: true` と `html_handling: "none"` を指定する（静的ファイルもまず Worker を通し、意味論を Node と揃えるため）。
- 契約は Node と同一である。`env`（バインディング）はページ・load・island・middleware には渡さない。`env` の届く先はサーバ設定ファイルの境界だけであり、アダプタは要求ごとに生成エントリの `bindEnv(env)` を呼び、生成エントリは最初の呼び出しだけを受け付けて `createCtx` の第1引数として渡す。Node では引数は `undefined` である。ctx はモジュールに保持されるため、Worker では isolate の寿命の間だけ生きる。メモリ実装のセッション保存やページキャッシュも isolate を跨がない。
- 実環境の検証は celld（実行エンジンは workerd）で行い、主要な機能が Node と同じ応答になることを HTTP で確認している。生成した設定そのままで `wrangler deploy --dry-run` も通る。

### ストリーミング SSR（非同期境界）

ページコンポーネントは同期の純粋関数のままに保ち、非同期は明示的な境界の中にだけ置く（Sol の `ServerNode::async_` と同じ考え方）。フレームワークが提供する `AsyncBoundary` コンポーネントがその境界であり、中身は children ではなくタスク関数（`() => Promise<ComponentChildren>`）で受ける。境界には `fallback`（解決まで出す内容）と `errorFallback`（例外時に出す内容）を渡せる。

- 有効化はページ単位の明示オプトイン（`export const streaming = true`）であり、`mode = "ssr"` のページでのみ意味を持つ。外側とフォールバックを含む HTML を先に流し、境界が解決するたびに差し替えチャンクを続けて流す（解決順は完了順）。island は境界の中にも置け、名前付きスロットとも共存する。
- 静的ビルドでは、ストリーミング指定の有無にかかわらず境界を全て解決した最終 HTML を書き出す。
- エラーの規則：境界内の例外はページ全体の 500 にはならず、境界のエラー表示に倒れる（`errorFallback` がなければ例外の中身を出さない既定の表示）。境界の外の例外は 500 ページである。
- ストリーミングページは `cache` を宣言してもページキャッシュの対象にしない。CSR ナビゲーションの取得には生成エントリが解決済み HTML を返す（差し替え用スクリプトは innerHTML 経由で実行できないため）。dev サーバはストリームを読み切ってから通常のページとして返す（正しさ優先）。入れ子の深さには上限（100世代）があり、超えた境界はエラー表示に倒れる。差し替えはインラインスクリプトに依存するため、CSP でインラインスクリプトを禁止する配信では境界が差し替わらない（nonce 対応は持たない）。

## 設定

設定は専用の `kamski.config.ts` 1本を正本とする（Sol/Astro の単一設定ファイルの形）。`defineConfig` ヘルパーで書く。素のオブジェクト export ではなくヘルパーにするのは、TypeScript では型と補完が要るためである。

項目はすべて任意：`routesDir`（`routes`）、`islandsDir`（`islands`）、`outDir`（`dist`）、`publicDir`（`public`）、`endpointsDir`（`endpoints`）、`feedsDir`（`feeds`）、`imagesDir`（`images`）、`serverFile`（`kamski.server.ts`）、`title`（`"kamski app"`）、`lang`（`"en"`）、`clientNavigation`（`false`）、`openapi`（未設定）、`site`（未設定。絶対 URL。設定すると sitemap を生成する）、`images`（未設定。`widths`／`quality`／`transformer`）。ディレクトリ設定と serverFile は空でない相対パスでなければならず、絶対パスと `..` の節を含むパスは拒否する。`site` は http(s) の絶対 URL でなければならず、末尾のスラッシュは解決時に取り除く。`images.widths` は正の整数、`images.quality` は 1〜100 の整数でなければならず、不正は解決時に落とす。

`clientNavigation: true` は CSR ナビゲーション（HTML 差し替え型の画面遷移）を有効化する明示のオプトインである。有効なアプリでは、ローダが同一オリジンの通常リンクのクリックを横取りし、新しいページの HTML を取得して本文を差し替え、履歴を更新し、新しい island をハイドレーションする。対象外のクリックと、取得や差し替えの失敗は通常遷移に倒す。

## パッケージの形

パッケージは2つに分かれている。フロントエンド側は `@kamski-js/frontend`（`packages/frontend`）で、サブパス export を持つ：`.`（利用者向けの面）、`./client`（ブラウザ loader）、`./vite`（Vite プラグイン）、`./build`（CLI が包むビルド本体）、`./dev`（dev サーバ）、`./server`（Node アダプタ）、`./cloudflare`（Workers アダプタ）、`./bun`（Bun アダプタ）、`./internal`（生成コードが import する内部部品の面。利用者向けの API ではない）。バックエンド側は `@kamski-js/backend`（`packages/backend`）で、設計は docs/backend-design.md に分けた。両パッケージとも npm に公開している。バックエンドはフロントエンドの内部を import せず、統合後はフロントエンドがバックエンドに依存する一方向である。画像の既定変換器のコーデック（`@jsquash/*`）は optionalDependencies であり、画像最適化を使わないアプリには入らない。

名前について：npm の `@kamski` スコープは他者のユーザー名で使えないため、パッケージはオーガニゼーション `kamski-js` のスコープに置く。フレームワークの呼び名と CLI の bin 名は kamski のままである。

peer dependency は `preact` と `@preact/signals`（アプリが UI ランタイムを持つ。Astro/Fresh と同じ）。`preact-render-to-string` と `vite-plus` は通常の依存（フレームワーク内部でのみ使う）。JSX ランタイムは `@kamski-js/frontend/vite` プラグインとビルド自身の oxc オプションで Preact の automatic runtime に固定する。

## ツールチェーン

- mise：Node（lts）、pnpm（latest）、Lean 用に elan。バージョンの固定は各所のファイル（`mise.toml`、`lean-toolchain` 等）が正本。
- TypeScript に厳格なフラグ集合（strict、noUncheckedIndexedAccess、exactOptionalPropertyTypes、verbatimModuleSyntax 等）と `@total-typescript/ts-reset`。
- Preact と `@preact/signals`（版は package.json が正本）。
- Vite+（VoidZero）：`vite.config.ts` 1本に Vite、Vitest、Oxlint、Oxfmt、tsdown（`vp pack`）の設定を集約し、`vp run` をタスクランナー、`vp check` をフォーマット＋lint＋型チェックの単一ゲートとする。

## 品質の仕組み

### コメント

ソース、テスト、bench にはコメントを書かない。意図や契約はテストの名前と検証で表現し、利用者に必要な説明はこの文書に置く。例外は2つだけある。config ファイル（`vite.config.ts`、`mutator.config.ts`、アプリの `kamski.config.ts` 等）には、設定の理由を簡潔なコメントで書いてよい（詳細な理由はこの節に置く）。もう1つは Vitest の `@vitest-environment` ディレクティブで、これはコメント形式でしか書けない機能する指定であり、shebang と同じくコメントとして数えない。

### lint

7カテゴリすべてを `error` にし、型感知 lint に加えて型チェック lint（`typeCheck: true` で本物の TS 診断が lint エラーになる）と `denyWarnings: true` を有効にする。方針は両パッケージ共通であり、逸脱とその理由はすべてここに書く。設定ファイル側には、理由の要点だけをコメントで置く。

全体で切っているルールと理由：

- `no-undef`：strict + noUncheckedIndexedAccess の tsc が上位互換。
- `no-undefined`：exactOptionalPropertyTypes の下では `undefined` は第一級の値であり、リテラルを禁じても何も得られない。
- `id-length`：短い名前は小さいスコープでは慣用的。
- `no-magic-numbers`：テストと名前の付いたローカル式の中の数値リテラルは、定数表にするより明確。
- `no-async-await`：async/await そのものを禁じるルールであり、Promise チェーンの方が明確なわけではない。
- `no-optional-chaining`：オプショナルチェーンは tsc が検査する慣用形。
- `no-rest-spread-properties`：オブジェクトの spread/rest は props・設定・検証結果の慣用形。
- `prefer-readonly-parameter-types`：すべてのパラメータに deep-readonly を強いる。DOM ノードや Preact の vnode は自身の型ですらそれを使っていない。
- `func-style`：関数宣言を意図的に使う。どちらが安全ということもない。
- `no-use-before-define`：モジュール内の宣言順は危険ではない。関数宣言は巻き上げられ、ヘルパーは API の下に置くのが自然。
- `sort-imports`、`sort-vars`、`sort-keys`、`one-var`：メンバー／キーの順序はフォーマットの領分で、oxfmt が持つ。
- `no-ternary`：小さい三項演算子は、このコードベースでは if/else の梯子より明確。
- `no-null`：null は利用する API 契約の一部（フロントエンドでは DOM/Preact、バックエンドでは検証対象の値そのものである JSON の null）。
- `import-style`：名前空間 import の教義は Node の名前付き import と衝突する。

複雑さは禁止ではなく予算化する：complexity ≤ 20、max-statements ≤ 50、max-lines-per-function ≤ 150、max-lines ≤ 400。

ファイル単位の override は境界が本当に違う場所だけに置く。理由のパターンは次の通り：

- console の解禁（`no-console` off）は、console がそのままユーザーインターフェースである場所だけ：CLI、dev サーバのログ。加えて、失敗の受け先自体が例外を投げる二重障害では最後の受け皿として console に残す場所（CSR ナビゲーションの fallback、フォームの onError）。
- 型アサーションの解禁（`typescript/no-unsafe-type-assertion` off）は、形が契約で固定され実行時に検証される動的な境界だけ：生成されたサーババンドルと設定の読み込み、発見専用エントリ、@jsquash コーデックの default export、実行時に検証するアプリ提供の変換器、Node の http サーバが必ず設定する値、実行時に検証してから渡るハイドレーションのペイロード、宣言から導いた型と実行時の変換の接続点。バックエンド固有分は docs/backend-design.md にある。
- `typescript/non-nullable-type-assertion-style` の解禁：「!」はプロジェクト全体で禁止されているため、表明が必要な境界では `as` の形を使う。
- `no-await-in-loop` の解禁は、順序が契約である逐次処理だけ：応答本体のストリーミング書き込み、静的候補の順序付き解決、ディレクトリ走査、作業ディレクトリを共有する Vite ビルド。バックエンド側は宣言の発見と requirement の解決も同じ事情である。
- その他の個別解禁：`src/serializer.ts` の `unicorn/no-useless-undefined` off（decode は undefined を明示的に返さなければならない）、`src/client/api-client.ts` の `max-classes-per-file` off（エラー型2つの継承関係が主題）、生成エントリのソースに `${...}` のリテラルが入る場所の `no-template-curly-in-string` off、`src/routing/manifest.ts` の `new-cap` 例外（メソッド名だけに限る）。
- テストとベンチの override は unsafe-* 系の緩和や明示的な型注釈の省略などに加え、検証対象そのものが理由になるものを含む（空の型になること自体を検証するテスト等）。

### テストとカバレッジ

lines/functions/branches/statements の100%が `vite.config.ts` のハードゲート。除外は次の5件のみ（いずれもカバーすべき実行時コードを含まない）：`src/index.ts` と `src/internal.ts`（再 export だけの barrel）、`src/ts-reset.d.ts` と `src/routing/middleware.ts`（型のみ）、`src/cli/cli-entry.ts`（プロセスエントリのシム。ビルドされた bin 経由でエンドツーエンドに検証される）。

テストはモジュールごとの単体テスト、serializer の fast-check 性質テスト、クライアント loader の happy-dom テスト（ファイル冒頭の `@vitest-environment` ディレクティブで指定）、fixture アプリをビルドする統合テスト、dev サーバとランタイムサーバを実際に立てるテスト、Node アダプタと Workers アダプタのパリティテストがある。変異テスト（mutator）は常時ゲートには入れず、利用者の指示があったときにだけ実施する運用である（テスト100%と形式検証は常時必須）。また、リポジトリ直下の `site/` で、この文書を正本として kamski 自身でドキュメントサイトをビルドし、ドッグフーディングとしている。節の見出しから URL スラッグへの対応は `site/prepare.mjs` だけが持ち、対応のない節が増えると生成は止まる。

### 証明

`proofs/` に Lean のモデルと証明がある。主張はモデルの性質までで、TS 実装そのものの証明ではない。詳細は `proofs/README.md`。

### ベンチマーク

フレームワークのホットパス（router、serializer、render 等）を mitata で計測する。計測方法は各パッケージの `bench/README.md`、現在の特性と数値は docs/performance.md。

## 現在の制限

現在の制限に加えて、方針として作らないと決めたものもここに明記する。

- ランタイムのアダプタは Node、Cloudflare Workers、Bun である。`env` のバインディングはサーバ設定ファイル（`createCtx`）にだけ渡し、利用者コード（ページ・load・island・middleware）へは公開しない（未実装ではなく方針）。ctx とメモリ実装の状態（セッション保存、ページキャッシュ）は isolate を跨がない。デプロイはフレームワークの範囲外で、生成した `.kamski/cloudflare/` を wrangler 等で行う。
- HMR は island のクライアントモジュールだけが対象である。ページと layout の編集はフルリロードで反映される。また、`useSignal` の値は prefresh の更新で初期値に戻る（Vite + prefresh の通常の挙動）。
- island の children は静的コンテンツのみであり、名前付き slots は必要になるまで作らない。
- `_middleware` は routes/ 直下のものだけがランタイムで適用される。入れ子 middleware は作らない。バックエンドに middleware はない。
- ページコンポーネントは同期の純粋な関数でなければならず、非同期ページは作らない（非同期なのは load と `AsyncBoundary` のタスクの中だけ）。ISR は持たない。ストリーミング SSR の差し替えはインラインスクリプト依存であり、CSP の nonce 対応は持たない。
- Markdown ページは静的パターンのみで、動的パターンはビルドエラーになる。MDX はない。
- sitemap は `site` 設定時のみ、SSG で描画されたパスだけを対象に生成する。RSS はビルド時（と dev の再ビルド時）の生成のみ。画像の最適化もビルド時のみで、対応形式は PNG／JPEG／WebP に限る（拡大はしない）。
- Lean の証明は形式のモデルについてのもので、TS コードについてのものではない。
- ベンチマークは単一マシンの開発時数値で、CI ゲートではない。
