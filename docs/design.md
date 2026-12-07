# kamski 設計メモ

kamski は小さな Web フレームワークである。JSX（Preact）コンポーネントを書き、デフォルトで静的 HTML を出力し、JavaScript は island のためだけに配信する。

設計の進め方は、個々の決定をその都度検討し、先行するフレームワークが良い答えを持っているところからは、その旨を明記して借りる、というものである。Astro、Fresh、mizchi/sol（とその前身 mizchi/luna）は差別化の相手ではなく学ぶ相手であり、結果として似た形になる部分はあるが、組み合わせを先に決めて当てはめたものではない。

借りたものの内訳を挙げると、出力モデル（デフォルトで SSG、デフォルトでゼロ JS、動的ルートはビルド時に展開する）は Astro から、ファイル規約（`routes/` と `islands/`、特殊ファイル、ファイル名がそのまま同一性になる）は Fresh から、「コンパイラによる暗黙の変換なし」の徹底は sol / luna からである。

この文書は現在の設計をトピックごとに整理したもので、各判断には理由と、習った相手がある場合はその出典を併記する。

なお、UI の反応性については Preact（仮想 DOM）を採る。Luna の中核にある fine-grained reactivity（仮想 DOM を持たず、Signal から DOM を直接更新する）は、Preact を選んだ時点で習う範囲外とした。習うのは island の境界と配信の設計であり、描画エンジンではない。

## ルーティングとルートモジュール

### ファイル規約

- ルートは `routes/` 配下のファイルで決まる（Fresh 流）。ページ以外のもの（文書シェル、api、404）も同居するため、Astro の `src/pages/` ではなく `routes/` を採る。
- パターンの綴りは `[name]`（1セグメント）と `[...name]`（残り全部）で、Astro/Fresh 共通の形。`index` ファイルはディレクトリそのものを指す。
- 末尾スラッシュは区別しない。静的ホスティングが `index.html` を解決する実態に合わせた仕様で、テストで固定している。
- 特殊ファイル：`_app`（文書シェル）、`_404`（404 ページ）、`_layout`、`_middleware`。`_middleware` は routes/ 直下のものだけがランタイムで適用される（入れ子は未対応）。静的ビルドは `_middleware` を分類するが適用しない。
- API はバックエンドのエンドポイント宣言（`endpoints/`、後述）が担い、ページ側に api ルートは持たない。`routes/api/` のファイルが残っていたら、移行先を案内するエラーでビルドを止める（黙ってページ扱いはしない）。パスの一部に `api` を含むだけのファイルは通常のページである。
- `.md` ファイルもページになる（Markdown ページ）。同名のコンポーネントページと衝突したらビルドエラーにする。`api/` 配下と `_` で始まる `.md` はページとして扱わない。
- `_404` は `dist/404.html` として出力され、`_app` が適用される。

### ルートモジュールの契約

ルートモジュールはデフォルト export（ページコンポーネント）を1つ持ち、任意で名前付き export を持つ。契約は `RouteModule` / `StaticPath` 型として `src/routing/manifest.ts` に固定されている。

- `getStaticPaths()` — 動的パターンでは必須。担当はパスの列挙だけで、`{ params }` の配列を返す。rest パラメータは文字列の配列で渡す。データの供給は `load` の担当であり、props を含むエントリは移行を案内するエラーにする。
- `title` — ページのタイトル。なければ設定の `title` にフォールバックする。文書（head を含む）の組み立て自体はフレームワークの仕事で、ページ側の関心事は export で受ける。head への要求が増えた場合は、仕組みを足すのではなく export を足す形で拡張する（現行は `title` と `meta`）。
- `meta` — head のメタ情報（`{ description?, image? }`）。出すタグは固定対応だけであり、指定した分だけ出す：description は meta description と og:description に、image は og:image に、og:title は title から出る。meta を export しないページには og タグを一切出さない。自動生成はしない。
- `load` — データ取得の唯一の出所。サーバ側でのみ実行される非同期関数で、`{ params, request, ctx }` を受け取り、直列化可能な props（プレーンなオブジェクト）を返す。静的ページではビルド時に具体パスごとに実行され、`prerender = false` のページではリクエストごとに実行される。ページコンポーネント自体は同期の純粋な関数であり、非同期なのは load だけである。リダイレクトと 404 は、フレームワークが export する `redirect(url, status?)` / `notFound()` の専用の結果値で表す。静的ビルド時に表現できない結果（リダイレクト等）は、黙って通さずスキップして理由を報告する。props に予約キー（`params` / `request` / `kamskiLoadResult`）を含めることはできない（`kamskiLoadResult` はリダイレクト等の結果値の目印そのものでもある）。ctx はサーバ設定ファイル（後述）が用意する共有オブジェクトであり、エンドポイントに渡るものと同じである。ctx の型は `LoadContext<Ctx>` / `LoadFunction<Ctx>` の型引数で付けられ、付けなければ `unknown` である（フィードの items も `FeedContext<Ctx>` で同じ書き味である）。ページコンポーネントの props 型は、型ヘルパ `LoadProps<typeof load>` で load の戻り値から導ける（redirect / notFound の結果値は型から除かれる）。手書きの props 型も使える。
- `cache` — `prerender = false` のページが任意で export する明示キャッシュの宣言（`{ ttl, tags? }`）。契約は「ランタイム（サーバ層）」の該当項にある。
- `streaming = true` — ストリーミング SSR のオプトイン。`prerender = false` の実行時ページでのみ意味を持つ。契約は「ストリーミング SSR（非同期境界）」の節にある。
- `prerender = false` — SSG からのオプトアウト。静的ビルドではこのルートはスキップして報告し、ランタイム（`kamski start`）と dev がリクエストごとに load → 描画を行う。列挙されていない params でも load は params を受けて動ける。ページは props として `{ ...props, params, request }` を受け取る。ページコンポーネントは同期の純粋な関数でなければならない（スロット回収の「直接1回呼ぶ」前提を保つため）。

ページコンポーネントは `{ ...props, params }` を受け取る。`params` はフレームワークの予約キーで、load の props に同名キーがあればエラーにする。データの出所は load の返した props に一本化されており、それ以外の取得フックは持たない。出所が1つであることが、静的ビルドとランタイムで同じ描画になることの根拠である。

フックを名前付き export にする形は、単一の設定オブジェクトにまとめる形より、ツリーシェイキング可能で grep しやすく、登録コードも要らないために選んだ。

### 文書シェル（_app）

`_app` はページを `children` として受ける普通の Preact コンポーネントである。Fresh の `_app` は `Component` を受ける形だが、Preact では children が標準の合成方法であり、追加の抽象は要らない。文書（`<!doctype html>` から `</html>` まで）の組み立てはフレームワークが行い、`_app` はその内側のシェルである。

### レイアウト（_layout）

`_layout` は、それが置かれたディレクトリ配下の全ページを包む。通常の Preact コンポーネントで、ページを `children` として受け（`_app` と同じ合成規約）、ページと同じく `params` を受け取る（型は `LayoutProps`）。入れ子はディレクトリ階層そのもので、外側から内側へ順に包む。layout 独自のデータ取得フックは持たない（データの出所は load の1つのまま）。`_404` にはルートの layout が適用される。layout の中で island を使うこともでき、収集と配信はページ内の island と同じ仕組みで動く。layout は children と params のほかに、ページが提供した名前付きスロット（`slots`）とページのデータ（`data`）を受け取る。

### 名前付きスロット

ページは `<Slot name="...">`（`kamski` から export されるコンポーネント）で、layout の特定の位置へ渡す断片を提供できる。合成時に回収されるのは、ページが返すツリーの最上位（フラグメントの直下を含む）にある Slot だけであり、名前のない Slot の中身はそのままページ本体に残る。layout は `props.slots` で受け取り、置き場所を決める。layout が描かなかったスロットの中身は出力されない（Astro の slot と同じ意味論）。同じ名前の Slot が複数あれば、出現順に連結する。

回収の仕組みにコンパイラは使わない。layout が適用されるページでは、フレームワークがページコンポーネントを直接1回呼び、戻り値のツリーから Slot を取り出す。したがってページコンポーネントは props だけから戻り値が決まる純粋な関数でなければならない（hooks は island 側で使う）。クラスコンポーネントは直接呼べないため回収の対象外である。layout がないページでは回収自体を行わず、Slot はその場で children を描く通常のコンポーネントとして振る舞う。island の内側の Slot は対象外で、island の children は静的コンテンツのままである。

### Markdown ページ

`routes/` に置いた `.md` ファイルはページになる（Astro の Markdown ページ）。変換は marked に任せ（GFM はデフォルトで有効）、独自の構文は足さない。生の HTML はそのまま通す。本文の HTML は div 要素の中身として出す（Preact のコンポーネントは HTML 文字列をそのまま戻り値にできないため）。

frontmatter は YAML 全体ではなく、検証できる小さな部分集合だけを認める：`key: value` のスカラ（文字列・数値・真偽値、引用符つき文字列）と、1段だけのマップである。リストや深い入れ子、文法の外の書き方は、行番号つきのエラーで止める。フィールドの対応は固定で、`title` / `meta` / `prerender` はルートモジュールの同名の契約に接続し、frontmatter 全体はモジュールの `data` になって layout が `props.data` で受け取る（Astro の Markdown レイアウトが frontmatter を受ける形）。

動的パターン（`[slug].md` など）の Markdown ページは未対応で、ビルドエラーにする。JSX を埋め込む MDX は、コンパイラによる暗黙の変換を持たない方針のため採用しない。

### エンドポイント（バックエンド宣言との統合）

API は `routes/` ではなく、バックエンド（`@kamski-js/backend`）の宣言方式に一本化した。エンドポイントはアプリ直下の `endpoints/`（設定 `endpointsDir` で変更可能）に置き、各ファイルが `endpoint({ method, path, input?, output, auth }, handler)` の宣言を default export する。URL は宣言が持ち、自動 prefix は付けない。宣言の詳細（output と auth の必須、デフォルト拒否、検証の関所、静的なディスパッチ表）は docs/backend-design.md にある。

統合の形：

- ビルドはエンドポイントを発見し、生成エントリの中でディスパッチ表を組み立てる。ページのパターンと GET／HEAD エンドポイントの宣言パスが重なったら（パラメータ同士の重なりを含む）、実行時の優先順位でごまかさずビルドエラーにする。エンドポイント同士の重複は backend 側の検査が落とす。
- 実行時は1つの統合ハンドラが、まずバックエンドのディスパッチ表に一致する要求をエンドポイントへ渡し、一致しなければ静的優先ランタイム（静的成果物 → 動的ページ → 404）へ進む。ただし宣言パスに一致してメソッドだけが違う場合は、ページへ渡さず API の 404（JSON `{ error: "not_found" }`、405 ではない）を返す。`kamski start` はこの統合ハンドラを1つの Node アダプタで listen する（サーバは2つ立てない）。dev も同じ規則でエンドポイントと動的ページを配信する。
- ctx はフロントとバックで共有する。アプリ直下のサーバ設定ファイル `kamski.server.ts`（設定 `serverFile` で変更可能）が `createCtx` を export し、生成エントリが起動後に一度だけ呼んで、エンドポイントの dispatcher と全ページの load に同じ ctx を渡す。サーバ設定ファイルが無いアプリでは ctx は空オブジェクト `{}` であり、エンドポイントも load も無いフロントだけのアプリもそのまま動く。
- 境界：load・エンドポイント・サーバ設定ファイルはサーバ側のコードであり、ブラウザ用バンドル（loader と island）には混入しない。load の props のうち island へ渡る分は、serializer の制約に従う。ブラウザからエンドポイントを呼ぶ境界は HTTP のままである。その上で、宣言から型付きクライアントを生成する：ビルド（と dev）は `.kamski/client.ts` を書き出し、`createClient()` が返すクライアントの `request("POST /api/echo", { body })` のような呼び出しが、宣言の input スキーマから入力型を、output から戻り型を受け取る。検証エラーの 400 は `ValidationError`（issues を保持）として型で扱える。生成はサーバエントリのバンドルより前に行う（island がクライアントを import するため、宣言の一覧は発見専用の小さなエントリを先に束ねて得る）。サーバ側モジュールがクライアントバンドルへ漏れることはない（生成物は宣言のデータと型だけを持つ）。
- フォーム送信ヘルパ（`@kamski-js/frontend/client` の `bindForm`）は、この型付きクライアントの上に薄く乗る island 専用の部品である。送信→呼び出し→検証エラーの項目別表示（`data-kamski-error-for="<項目>"` の要素へメッセージを入れ、入力に `aria-invalid` を付ける）までを担い、検証以外の失敗は必須の `onError` へ渡す（握りつぶさない）。ページのデータ取得（load）とは二重化しない。
- OpenAPI：設定 `openapi: { title, version, file? }` を有効にすると、ビルド時に宣言とスキーマから OpenAPI 3.1 文書を生成し、出力先（既定 `dist/openapi.json`）へ書き出す。エンドポイントのないアプリではファイルを作らず、理由を notes に残す。変換の規則は docs/backend-design.md（`src/build/openapi.ts`）。

## island

- island の境界は明示的なコード `defineIsland(component, options?)` であり、JSX ディレクティブやコンパイラ変換ではない（Sol/Luna の「暗黙の変換なし」）。書いたものがそのまま動く。ビルドは `islands/` を走査し、island ごとにクライアントモジュールを生成する。
- **island の同一性はファイル名**（拡張子を除いたもの）である。名前を文字列引数で二重に管理しないためで、対応するファイルのない island の SSR はエラーになり、サブディレクトリ違いの同名ファイルはビルドエラーになる。ファイル名は `[A-Za-z][A-Za-z0-9_-]*` に一致しなければならない。
- SSR 時の登録は Preact context のコレクタ経由で、ラッパー要素は `<kamski-island data-kamski-island data-kamski-id data-kamski-src data-kamski-trigger>` で、モジュールの URL（`data-kamski-src`）が island の同一性になる。island の外側はすべて静的 HTML のままになる（Fresh の island 観）。
- ハイドレーションのトリガーは Astro の語彙（load / idle / visible / media / only）を `trigger` オプションとして綴り直したもの。静的出力が背骨である以上、配信する JS をページの必要に応じて絞る語彙が要る。既定は `load` で、`defineIsland(component)` とオプション自体を省略できる（大半の island は load で足りるため、儀式を減らす形にした）。条件を満たすまで island の JS は読み込まれない。
- **island の children は静的コンテンツとして扱う。** children はコンポーネントに props として渡らず、直列化もされない。SSR では island 要素の中に `<kamski-children>` 要素として描かれ、クライアントでは loader がその DOM をいったん取り外してハイドレーションの突き合わせから外し、終わったら末尾に戻す。つまり children は「island の中に置かれた静的 HTML」であり、コンポーネントがその配置を選ぶことはできない。children の中に island を入れ子にすることはでき、同じ描画パスで収集される。名前付き slots は持たない（children 一本）。
- クライアント loader（`@kamski-js/frontend/client` の `mountIslands`）はペイロードを読み、エントリごとに、その island 自身のモジュールを動的 import してから、トリガーに応じてハイドレーションをスケジュールする：load/only は即時、idle は `requestIdleCallback`（なければ200msタイマにフォールバック）、visible は `IntersectionObserver`、media は `matchMedia` と change リスナ。`only` の island はクライアント描画（`render`）、他は `hydrate`。load/only の完了と失敗は `mountIslands` の promise に返る。
- island のコードは island ごとに1モジュール（`assets/islands/<名前>.js`）として出力され、実際に使われた island の分だけが作られる。loader 本体（`assets/client.js`）は island のコードを含まず、ペイロードの走査とモジュールの読み込みだけを行う（Luna の配信設計）。名前のレジストリは持たない。

## 直列化

island の props は `serializer.ts` のタグ付き JSON エンコーディング（`{"$":"date","v":…}` など）で直列化し、JSON ペイロードの script タグとして文書に埋め込む。属性へのエンコード（Astro 式）は、props が大きい場合に長さと可読性で劣るため採らない。`</` をエスケープするので、props が script 要素を抜け出すことはない。

- 直列化できるのは：プリミティブ（bigint と特殊な数 NaN、±Infinity、−0 を含む）、文字列、真偽値、Date、RegExp、素のオブジェクトと配列、Map、Set、内部の値が直列化可能な Preact Signal、そしてそれらの間の共有参照・循環参照（`id`/`ref` レコードで round-trip する）。このリストは Fresh の「直列化可能な props」から来ている。
- 関数、シンボル、クラスインスタンスは `SerializeError` で拒否する。TS 側の鏡像が `Serializable<T>` 型で、型と実行時の両方で同じ境界を守る。
- デコードは `Object.defineProperty` でプロパティを定義するため、`"__proto__"` キーはプロトタイプ汚染ではなく自前プロパティになる。fast-check の性質テストがこの性質と、`-0` を保存すべきことを検出した。
- 形式を自前で持つのは、Lean のモデル（後述）と対応させるためと、Signal・−0・型付き拒否まで含めた境界を1箇所で管理するためである。devalue や superjson では、その全部は面倒を見切れない。

### 深さの上限と Lean

直列化は深さの上限 `maxDepth`（デフォルト512）を持ち、それより深いペイロードを拒否する。これは Lean のモデルから来た形である。素朴な再帰的 decode は Lean の終了性検査に落ち、明示的な fuel を与えて初めてモデルが通る。その制約が TypeScript 側の設計も決めた。証明の正確な範囲（TS コードについての証明ではなく、モデルの性質であること）は `proofs/README.md` にある。

## ビルドと出力

- CLI コマンドは `kamski build [root]`、`kamski dev [root]`、`kamski start [root]` と `kamski new <name>` の4つ（Sol の小さな CLI 表面）。`new` は最小プロジェクト（package.json、`kamski.config.ts`、ページ1つ、エンドポイント1つ、`kamski.server.ts`）を生成する。テンプレートはパッケージ内に文字列として持ち、名前の検証（パスの区切りや相対指定の拒否）と、既存の空でないディレクトリへの上書き拒否を行う。依存のインストールは行わない。ビルドは設定を読み、routes/ を走査して manifest を作り、Vite の SSR ビルドで全ルートを描画し、静的 HTML を書き出す。
- island のないページにはスクリプトを一切出さない。クライアント loader は、実際に island を使ったページが1つでもある場合にだけ `assets/client.js` として出力される。「デフォルトでゼロ JS」は希望ではなく、テストされる性質である。
- クライアント資産（loader と island）は lib 形式の1回の Vite ビルドで作る。loader と island を別々のビルドで作ると preact の実体が分かれて `@preact/signals` のフックが描画側に繋がらず、ハイドレーションが壊れ得た。lib 形式なのは、アプリ形式のビルドが落としてしまう island モジュールの default export を残すためでもある。
- サーババンドル（生成エントリの SSR ビルド）では `@preact/signals` と `@preact/signals-core` を外部として扱い、バンドルへ取り込まない。取り込むと、ビルドプロセス側が読み込む実体と二重に preact の options を書き換え、island のないアプリの SSR が `Cycle detected` で落ちる。preact と同じく、アプリ側が依存として持つことが前提である。
- `public/` 配下のファイルはそのまま出力先へコピーする（Astro の規約）。出力モデルが背骨なので、静的アセットも Astro 側に寄せた。
- 作業ファイルは `.kamski/` に生成され、出力先はデフォルトで `dist/`。
- 型付きルート：ビルドと dev は `.kamski/types.d.ts` を生成し、`kamski/routes` モジュールとして `RoutePath`（ページパターンのリテラル型の和）、`RouteParamsMap`（パターンごとの params の型）と `RouteParams<P>` を宣言する。利用側は `RouteParams<"/blog/[slug]">` のようにパターンを指定して、そのルートの params の型を受け取る。生成エントリが Markdown のソースを読むための `*.md?raw` の宣言も同じファイルに置く。
- 生成エントリ（サーバ／loader／island ごと）に `@ts-nocheck` は付けない。生成コードも型検査の対象で、検査は利用者プロジェクト側で行う（プロジェクトの tsconfig の include に `.kamski` を加える。Astro や Next.js が生成物をプロジェクトの検査に乗せる形）。ページごとに異なる props の型を `RouteModule` の契約型へ寄せる変換は、生成コードの集約点でだけ `unknown` を経由し、それ以外に型の例外はない。生成エントリが実際に型検査を通ることは、fixture アプリに対するテストで保証する。

### 画像の最適化（ビルド時）

静的優先の思想に合わせ、画像の変換は実行時ではなくビルド時にだけ行う（Astro の Image と同じ判断）。

- 元画像は `images/`（設定 `imagesDir`）に置く。ビルドは対応形式（PNG／JPEG／WebP）のファイルを走査し、幅ごとの変種と WebP 変種を生成して `.kamski/images/`（staging）に置き、寸法と変種の一覧を生成マニフェスト（`.kamski/images.ts`）に固定する。出力時には staging から `dist/images/` へ写す。元画像そのものも `dist/images/` に複写される（最大幅・元形式の変種は生成せず複写を指す）。
- 変種の幅は設定 `images.widths`（既定は 320／640／960／1280）の中で元画像より小さいものと、元幅そのもの。拡大はしない。形式は WebP と元形式（元が WebP なら WebP のみ）。品質は設定 `images.quality`（既定 80、WebP／JPEG のエンコード品質）。
- ページからは `Image` コンポーネント（`@kamski-js/frontend` の export）で使う。サーバ描画ではマニフェストを context 経由で受け取り、WebP 変種があれば `<picture>`（webp の `<source>` と元形式の srcset を持つ `<img>`）を、なければ `<img>` の srcset を出す。寸法（width／height 属性）はマニフェストから付け、既定の `loading` は `"lazy"`。`widths` で srcset の幅を絞れる。マニフェストに無い `src` は黙って壊れた画像を出さずエラーにする。サーバ描画の外（クライアント側の island 内など、マニフェストが届かない文脈）では元画像への素の `<img>` に倒れる。
- 変換器は差し替え可能な境界である（`ImageTransformer`：decode／resize／encode）。既定実装は WASM コーデック（`@jsquash/png`／`@jsquash/jpeg`／`@jsquash/webp`／`@jsquash/resize`、Squoosh のコーデック）であり、ネイティブ依存は持たない。WASM はプラットフォーム非依存で、ビルド時にだけ動くため、sharp のようなネイティブ依存を持ち込む理由がない、という判断である。コーデックは optionalDependencies として置き、使う時点で動的 import する（入っていなければ黙って劣化させず、導入方法を案内するエラーにする）。Node ではコーデックの自動初期化（file: URL の fetch）と `ImageData` グローバルが使えないため、WASM バイナリをファイルから読んで手動で初期化し、`ImageData` は不足時に最小の形を補う。WebP エンコーダは SIMD 版でなく通常版を使う（ビルド時にだけ動くため、初期化分岐を増やしてまで速度を取る場所ではない）。
- アプリは設定 `images.transformer` で自前の変換器モジュール（例：sharp ベース）を指せる。モジュールはアプリ相対パスで、`transformer` 名前付き export か default export が契約（decode／resize／encode の3関数）を満たすこと。読み込みは通常の動的 import で行うため、モジュールは Node が直接読める形（素の JS、または型を取り除くだけで読める TS）である必要がある。契約を満たさなければビルドエラーにする。

### sitemap と RSS（ビルド時）

どちらも実行時に描く経路は作らず、ビルド時に静的ファイルとして書き出す。出力は public/ の複写より後に書く（フレームワークの生成物が正であり、public の同名ファイルより優先する）。

- sitemap：設定 `site`（サイトの基底 URL、絶対 URL。末尾スラッシュは解決時に取り除く）がある場合だけ `dist/sitemap.xml` を生成する。対象はプリレンダリングされた具体パスから `/404` と `/500` を除いたもので、順序は描画結果の順序のまま。`prerender = false` の実行時ページは含めない。`site` が無ければ生成しない（public に置いた sitemap.xml はそのまま出る）。
- RSS：フィード宣言は `feeds/`（設定 `feedsDir`）に置き、`feed()` の宣言を default export する。形はエンドポイント宣言や load と揃えた「宣言＋非同期の items 関数」であり、items は load と同じ共有 ctx を受け取る。宣言は出力パス（`/` 始まりで `.xml` 終わり）・タイトル・チャンネルの link（絶対 URL）を持ち、不正は定義時に TypeError で落とす。出力は RSS 2.0 で、項目の link はチャンネルの link から解決し、guid は無ければ解決済み link（isPermaLink="true"）、date は RFC 822 の pubDate になる。フィード同士で出力パスが重なれば黙って上書きせずビルドエラーにする。dev では再ビルドのたびに items を実行し直し、生成 XML を public より優先して配信する。

### dev サーバ

`kamski dev [root]` は、SSG と同じ生成エントリ・同じ描画経路を使い、リクエストごとに描画する dev サーバ（デフォルトは 127.0.0.1:5173）。

- 描画はオンデマンドである。動的ルートは URL の params で描くため、`getStaticPaths` に列挙されていない params でも load が params を受けて表示できる。`prerender = false` のルートもランタイムと同じくリクエストごとに load → 描画する。load の redirect は Location で返し、notFound は 404 ページに倒す。
- エンドポイントも dev で配信する。統合ハンドラと同じ規則（宣言に一致すればエンドポイント、しなければページ）で、エンドポイントのファイルと `kamski.server.ts` の変更も再ビルドの検出対象である。dev でも `_middleware` はページ処理と、どのページにも一致しない場合の 404 に適用される（実行時と同じ範囲。静的ファイルとエンドポイントには適用しない）。
- 変更の検出はポーリング（300ms）で行い、検出したら通常のビルド（生成エントリ→Vite ビルド→バンドルの読み直し）を再実行する。Vite の dev サーバや rollup の watch に任せなかったのは、VM やコンテナで inotify が枯渇・不発になる環境では変更を取りこぼすことを実測したためで、小規模な SSG アプリではポーリングと再ビルドのコストは無視できる。ビルドが成功したら、開いているページへ SSE で知らせて再読み込みさせる（HMR ではなくフルリロード）。ビルドに失敗している間は、最後に成功した状態では配信せず、ページとエンドポイントへのリクエストにエラーを返す。検出対象は routes／islands／endpoints に加えて feeds と images であり、フィード宣言や元画像の変更も再ビルド（フィードの再描画・画像の再生成）とフルリロードに乗る。ページと layout の反映はこの自動リロードが契約であり、状態保存型のページ HMR は持たない（対象は island だけ、上記 HMR の項）。
- dev でもフィードと生成画像を配信する。フィードは再ビルド時に生成した XML を（public の同名ファイルより優先して）返し、生成画像は staging（`.kamski/images/`）から `/images/` で返す（ビルドの `dist/images/` と同じパス規則）。
- HMR：island のクライアントモジュールは、組み込みの Vite dev サーバ（middleware モード）が `@prefresh/vite`（prefresh）付きで配信する。ページには Vite の HMR クライアント（`/@vite/client`）を差し込み、island コンポーネントの編集は prefresh の通常の振る舞いの範囲で、フルリロードなしに状態を保ったまま反映される。独自の状態保存機構は作らない。Vite 側のファイル監視もポーリング（300ms）にし、inotify 枯渇環境でも変更を取りこぼさない。既存 island の中身だけの変更では、フレームワーク側は SSR 用バンドルを静かに作り直すだけで SSE の再読み込み通知は送らない。ルートや設定、ファイルの増減などの構造的な変更は再ビルド＋フルリロードであり、HMR が適用できない場合の安全網として残る。ページと layout は SSR で描かれるため、その編集は引き続きフルリロードで反映される。
- dev の loader は Vite のモジュールグラフから配信する（`/@fs/` の生成エントリ）。ビルド済み loader（`/assets/client.js`）を配信すると、そのバンドル内の preact と Vite が island へ配信する preact が分かれ、`@preact/signals` のフックが繋がらず、dev でだけハイドレーションが壊れるためである。Vite の監視からは `.kamski/`（生成物）を外している。再ビルドが生成エントリを書き直すたびに、受け手のないモジュール変更としてフルリロードが送られ、island の HMR が毎回負けてしまうためで、削除された island の資産は生成エントリの実在確認で配信を落とす。
- island のみの編集ではフルリロードされず、フックに保持した状態（`useState`）は保たれ、構造的な変更ではフルリロードに落ちる。ただし `useSignal` の値は prefresh の更新で初期値に戻る。`useSignal` は値を `useMemo` に保持する実装であり、素の Vite + prefresh でも同じ挙動になるため、フレームワーク側の欠陥ではない。

## ランタイム（サーバ層）

サーバランタイムは SSG とは独立した層である（sol が SSG を別に切り分けた形と同じく、静的出力の経路はそのままに、動的な経路は別レイヤが担う）。

- 核は環境に依存しない fetch ハンドラ（`src/routing/runtime.ts`）である。`Request` を受けて `Response` を返し、Node の API（http／fs／path）は使わない。描画は SSG／dev と同じ生成エントリの `renderRuntimeRoute` を使い、二つ目の描画経路は作らない。リクエストをまたぐ状態はモジュールスコープに持たない（isolate が退役する環境でも壊れないため）。
- アダプタが環境依存（listen、静的ファイルの解決、バインディング）を担う。サーバ起動関数の名前はパッケージごとに意味が違うため統一しない：バックエンドの `listen(handler, options)` は fetch ハンドラを Node の http に載せるだけの部品であり、フロントエンドの `startServer` / `startBunServer` はビルド込みでアプリを起動する入口である。入力も責務も違うものを同名にすると、かえって契約が見えにくくなる。実装済みは Node アダプタ（`src/server/server.ts`、`@kamski-js/frontend/server` の `startServer`）、Cloudflare Workers アダプタ（`src/server/cloudflare.ts`、`@kamski-js/frontend/cloudflare` の `createWorker`）、Bun アダプタ（`src/server/bun.ts`、`@kamski-js/frontend/bun` の `startBunServer`／`createBunHandler`）であり、`kamski start [root]` は Node アダプタの薄い CLI ラッパである。デフォルトは 127.0.0.1:8080 で、dev の 5173 と同じくハードコードする（設定項目や CLI オプションは足さない）。起動時に SSG ビルドを行い、dist と生成エントリを用意してから配信する。Bun は統合ハンドラが fetch 形であることを利用する薄い層で、入口契約（ビルドしてから listen、戻り値は `{ port, close() }`）と静的解決の候補規則は他アダプタと同一であり、違うのは静的ファイルの読み込み（Bun.file）と serve の呼び方だけである。ランタイムのグローバル（`Bun`）は実行時にだけ存在するため globalThis から引き、無い環境でサーブを始めようとすれば明示的に落とす。静的解決の共通実装は `src/server/static-files.ts` に一本化してある（候補順序と解決結果のメモ化は全アダプタ共通で、読み込み方法だけが違う）。
- 配信は統合ハンドラの規則である。まずバックエンドのディスパッチ表に一致する要求をエンドポイントへ渡し（宣言パスに一致してメソッドだけが違う場合は JSON の 404）、次に GET／HEAD では dist の静的成果物を探し、あれば再描画しない。ランタイムが描くのは `prerender = false` のページだけであり、リクエストごとに load → 描画を行う。
- ランタイムはリクエスト時に `kamski.config.ts` を読んだり routes/ を走査したりしない。ルートの合成は生成エントリ（ビルド時）に閉じている。Node アダプタの起動時のファイル作業は dev と同じくアダプタの責務である。
- エラー：アプリが `routes/_500` を置けば、load やページ描画の例外に対する 500 応答にそのページを使う（ビルドは `dist/500.html` も出す。カスタム 404 の `routes/_404` と対の仕組み）。_500 自体が失敗するか置かれていなければ、最小の 500 に倒す。本文には例外の中身を出さず、固定の文言（`internal error`）だけを返す（バックエンドの 500 と同じ方針。例外の詳細はサーバ側の観測フックで追える）。オーバーレイは持たない。dev は同じ規則で _500 を試し、開発支援として例外の中身を表示する。
- load ページの明示キャッシュ：`prerender = false` のページは `cache = { ttl（秒）, tags? }` を宣言できる。宣言したページだけが、描画結果をランタイム内のメモリに保持し、TTL の間は load を再実行しない（キーはルートパターン＋パス）。既定はキャッシュなし。安全側の規則として、Authorization / Cookie ヘッダのある要求では宣言があってもキャッシュを使わず、保存もしない（認証が絡むページを共有キャッシュへ入れないため）。再検証は TTL 切れで load を再実行する単純な形であり、タグによる無効化は生成エントリが export する `invalidatePageCache(tags)` で行う。
- 観測フック：`kamski.server.ts` は `hooks`（`onRequest` / `onResponse` / `onError`）を export できる。フックは要求と応答のスナップショット（凍結したコピー）を受け取る通知専用であり、戻り値で処理を変える経路は型にも実装にもない。統合ハンドラと dispatcher の両方から呼ばれるが、1つの要求への通知は処理した層から1回だけである（エンドポイントの要求は dispatcher 側、ページと静的は統合ハンドラ側）。フックの例外は握りつぶす（観測が本体を壊さない）。dev では dispatcher 側のフックだけが生成エントリ経由で効く。
- 応答のストリーミング：Node アダプタ（server）と dev は、応答本体を全読み込みせずストリームのまま書く（SSE のような長い応答のため）。ただし最初のチャンクを読むまではヘッダを送らない。本体が即座に失敗した場合に 500 へ倒せる契約を保つためであり、backend 側のアダプタも同じ規則である。
- dev サーバも同じ規則で配信する（エンドポイントと `prerender = false`＋load のページを含む）。

### _middleware

`routes/_middleware`（直下のみ）の default export が middleware になる。契約は Fresh 流で、`(request, next)` を受け取る。`next()` を呼ばずに `Response` を返せば短絡し、`next()` の戻りの `Response` の headers を書き換えて返してもよい。適用範囲はランタイムの動的なページ処理（`prerender = false` ページ）と、どのページにも一致しない場合の 404 であり、静的成果物は middleware を通らない。dev でも同じ範囲に適用される。バックエンドのエンドポイントにも適用しない（backend に middleware の概念はない）。middleware からページへ値を渡す仕組みは持たない（データの出所は load の1つのまま）。静的ビルドは `_middleware` を分類するが適用しない。

### アダプタの境界と Cloudflare Workers

Cloudflare Workers アダプタは、核（`src/routing/runtime.ts`）には手を入れない。アダプタは「fetch エントリ＋静的アセット（Workers Assets）」であり、生成エントリと `createWorker` が核へ静的解決を注入する。

- `kamski build` が `.kamski/cloudflare/` に Worker エントリ（`worker.ts`）と wrangler 形式の設定（`wrangler.jsonc`）を生成する。`kamski.config.ts` に項目は足さない。デプロイはフレームワークの仕事ではなく、生成物を wrangler 等で外部から行う（CLI に deploy は足さない。`kamski dev`／`kamski start` は Node 専用のまま）。
- Worker エントリは、Vite がビルドしたサーババンドル（`.kamski/server/entry-server.js`）を取り込む。これは Node アダプタが読み込むのと同じ成果物であり、描画経路は1つのままである。生成エントリの TSX ソースを直接取り込む形にしなかったのは、wrangler／celld が使う esbuild が Vite の `?raw` 取り込み（Markdown ページ）を処理できないためで、実測で確認した判断である。
- 静的解決は Workers Assets バインディング（`env.ASSETS.fetch`）越しに行い、候補の意味は Node と同じ（`[相対パス, 相対パス.html, 相対パス/index.html]`、`/` は `index.html`）。生成する wrangler 設定は `run_worker_first: true` と `html_handling: "none"` を指定する：静的ファイルもまず Worker を通し、候補探索と「静的成果物に middleware を適用しない」意味論を Node と揃えるためである。
- 契約は Node と同一である。動的ページは `{ ...props, params, request }` を受け取る同期の純粋な関数のままで、`env`（バインディング）はページ・load・island・middleware には渡さない。
- Workers でも統合ハンドラがそのまま動く。エンドポイントや load を使うアプリでも Worker 出力は常に生成され、生成エントリがバックエンドのディスパッチ・load の実行・ページ描画・静的アセット配信を担う。生成エントリがバックエンドの経路表を組む純粋なモジュール（`route-table`）を直接取り込む形にしてあるため、Node 専用モジュールへの依存はバンドルに残らない。
- `env` の届く先はサーバ設定ファイルの境界だけである。アダプタは要求ごとに生成エントリの `bindEnv(env)` を呼び、生成エントリは最初の呼び出しだけを受け付けて、`createCtx` の第1引数として渡す。Node では `bindEnv` は呼ばれず引数は `undefined` であり、引数なしで書かれた既存の `createCtx()` はそのまま動く。ctx はモジュールに保持されるため、Worker では isolate の寿命の間だけ生きる。メモリ実装のセッション保存や load ページキャッシュも同じであり、isolate を跨がない（永続化が要る場合は外部の保存先を ctx 経由で差し込む）。アダプタ自身が `env` を使うのは ASSETS の解決と `bindEnv` の受け渡しだけである。アダプタの実行経路に Node API はない（celld の Node 互換が部分的であるため、これは互換条件である）。
- 実環境の検証は celld（実行エンジンは workerd）で行い、静的ページ、load ページ、エンドポイント、セッション／CSRF、multipart、SSE、OpenAPI 等が Node と同じ応答になることを HTTP で確認している。生成した設定そのまま（`.kamski/cloudflare/wrangler.jsonc`）で `wrangler deploy --dry-run` も通る。celld との差異：`celld deploy` は `assets.directory` がプロジェクト内にあることを要求する（wrangler は `../../dist` のままで受け付ける）。もう1点は上記の `?raw` で、これは celld でも wrangler でも同じ制約である。

### ストリーミング SSR（非同期境界）

ページコンポーネントは同期の純粋関数のままに保ち、非同期は明示的な境界の中にだけ置く（Sol の `ServerNode::async_` と同じ考え方）。フレームワークが提供する `AsyncBoundary` コンポーネントがその境界であり、中身は children ではなくタスク関数（`() => Promise<ComponentChildren>`）で受ける。タスクの中だけが非同期のデータ取得と描画を行い、外側は同期で描かれる。境界には `fallback`（解決まで出す内容）と `errorFallback`（例外時に出す内容。値、または例外を受け取る関数）を渡せる。

- 有効化はページ単位の明示オプトイン（`export const streaming = true`）であり、`prerender = false` の実行時ページでのみ意味を持つ。ストリーミングでは、まず外側と境界のフォールバックを含む HTML を流し、境界が解決するたびに差し替えチャンク（隠し要素＋インラインスクリプトで目印区間を差し替える）を続けて流す（out-of-order streaming）。解決順は宣言順ではなく完了順であり、入れ子の境界は親の後に続く。island は境界の中にも置け、ページ全体の island ペイロードはストリームの最後（ドキュメントの tail）にまとめて流れる。名前付きスロットとも共存する（境界はスロットの中にも置ける）。
- 静的ビルドでは、ストリーミング指定の有無にかかわらず境界を全て解決した最終 HTML を書き出す。境界のないページ、オプトインしていない実行時ページは一括で描く。
- エラーの規則：境界内の例外はページ全体の 500 にはならず、境界のエラー表示に倒れる。`errorFallback` がなければ、例外の中身を出さない既定の表示（固定文言と `data-kamski-async-error` 属性付き）になる（アプリが `errorFallback` を渡した場合は、その関数に例外が渡る）。境界の外の例外は 500 ページである。ストリーミング応答でも最初のチャンクを引いてから応答を作るため、外側の即時失敗は通常の 500 に倒せる（SSE と同じ規則）。
- キャッシュとの関係：ストリーミングページは `cache` を宣言してもページキャッシュの対象にしない（部分的に描いた HTML を保存する意味がなく、境界のタスクは要求ごとに走るべきものであるため）。
- CSR ナビゲーションとの関係：ナビゲーションの取得は `x-kamski-navigation` ヘッダを付け、生成エントリはその要求にはストリーミングではなく解決済み HTML を返す。差し替えは innerHTML／DOMParser 経由であり、差し替え用スクリプトを実行できないためである。
- dev サーバは逐次表示より正しさを優先し、ストリームを読み切ってから通常のページとして返す（差し替えスクリプトは本文に残るため、ブラウザ側でも境界は差し替わる）。
- 入れ子の深さには上限（100世代）があり、超えた境界はエラー表示に倒れる（自己再帰するタスクへの歯止め）。境界のフォールバック内にあった境界は、外側が解決した時点で目印ごと破棄され、中身は描かれない。
- 制限：差し替えはインラインスクリプトに依存するため、CSP でインラインスクリプトを禁止する配信では境界が差し替わらない（フォールバックが残る）。スクリプトの nonce 対応は持たない。クライアント描画の文脈（サーバ描画の外）では境界はフォールバックだけを描く。

## 設定

設定は専用の `kamski.config.ts` 1本を正本とする（Sol/Astro の単一設定ファイルの形）。`defineConfig` ヘルパーで書く。素のオブジェクト export（Sol 式）ではなくヘルパーにするのは、TypeScript では型と補完が要るためである。

項目はすべて任意：`routesDir`（`routes`）、`islandsDir`（`islands`）、`outDir`（`dist`）、`publicDir`（`public`）、`endpointsDir`（`endpoints`）、`feedsDir`（`feeds`）、`imagesDir`（`images`）、`serverFile`（`kamski.server.ts`）、`title`（`"kamski app"`）、`lang`（`"en"`）、`clientNavigation`（`false`）、`openapi`（未設定）、`site`（未設定。絶対 URL。設定すると sitemap を生成する）、`images`（未設定。`widths`／`quality`／`transformer`）。ディレクトリ設定と serverFile は空でない相対パスでなければならない（絶対パスは拒否）。`..` の節を含むパスも、アプリのルートの外を指すため拒否する。設定がマシン間で移植可能であるため。`site` は http(s) の絶対 URL でなければならず、末尾のスラッシュは解決時に取り除く。`images.widths` は正の整数、`images.quality` は 1〜100 の整数、`images.transformer` は空でない相対パスでなければならず、不正は解決時に落とす。

`clientNavigation: true` は CSR ナビゲーション（Sol 式の HTML 差し替え）を有効化する明示のオプトインである。有効なアプリでは、ローダが同一オリジンの通常リンクのクリックを横取りし、新しいページの HTML を取得して本文を差し替え、履歴を更新し、新しい island をハイドレーションする。対象外のクリック（修飾キー、別タブ指定、ダウンロード、外部オリジン等）は通常遷移のままにし、取得や差し替えに失敗した場合も通常遷移へ倒す。無効なアプリでは通常遷移だけであり、ローダ自体が出力されない（island のないページでは loader の script がこのためだけに付く）。

## パッケージの形

パッケージは2つに分かれている。フロントエンド側は `@kamski-js/frontend`（`packages/frontend`）で、サブパス export を持つ：`.`（利用者向けの面。serializer、island、render、config、manifest、画像コンポーネント、フィード宣言、load のヘルパと型）、`./client`（ブラウザ loader）、`./vite`（Vite プラグイン）、`./build`（CLI が包む SSG ビルダ）、`./dev`（dev サーバ）、`./server`（Node ランタイムアダプタ）、`./cloudflare`（Cloudflare Workers アダプタ）、`./bun`（Bun アダプタ）、`./internal`（生成コードが import する内部部品の面。利用者向けの API ではない。`.` の公開面と分けたのは、生成物の都合で要る部品を利用者の目に触れる面へ混ぜないため。核である runtime はサブパスとして公開せず内部モジュールのまま）。バックエンド側は `@kamski-js/backend`（`packages/backend`、private）で、設計は docs/backend-design.md に分けた。2つは部品として分かれており、バックエンドはフロントエンドの内部を import しない。統合後はフロントエンドがバックエンドに依存する（`@kamski-js/frontend` の dependencies に `workspace:*` で入り、ビルドが宣言の組み立てと dispatcher を束ねる）。依存の向きは一方向のままである。画像の既定変換器のコーデック（`@jsquash/png`／`@jsquash/jpeg`／`@jsquash/webp`／`@jsquash/resize`）は optionalDependencies であり、画像最適化を使わないアプリには入らない。

名前について：npm の `@kamski` スコープは他者のユーザー名で使えないため、パッケージはオーガニゼーション `kamski-js` のスコープに置く。素の `kamski` というパッケージ名は使わない（一般名の名前空間を占有しないため）。フレームワークの呼び名と CLI の bin 名は kamski のままである。

peer dependency は `preact` と `@preact/signals`（アプリが UI ランタイムを持つ。Astro/Fresh と同じ）。`preact-render-to-string` と `vite-plus` は通常の依存（フレームワーク内部でのみ使う）。preact を通常の依存に置くと、pnpm の厳密な解決でアプリ側のビルドが失敗する。その実測がこの形の根拠である。

JSX ランタイムは `@kamski-js/frontend/vite` プラグインとビルド自身の oxc オプションで Preact の automatic runtime に固定する（Fresh 2 の Vite プラグイン路線）。

## ツールチェーン

- mise：`node = "lts"`（26.13.1）、`pnpm = "latest"`（12.23.0）、`github:leanprover/elan = "latest"`。vite-plus は mise ではなく pnpm の依存として入れる。
- Lean は mise → elan 経由。elan は Lean のツールチェーン管理ツール（rustup と同じ形）で、mise は入口、elan が管理者であり、バージョンの正本はプロジェクトの `lean-toolchain`（Lean 4.36.0）。apt の elan 4.1.2 は古く、sudo 必須で、プロジェクト単位に固定できないため不採用。
- TypeScript 7.0.2 に厳格なフラグ集合（strict、noUncheckedIndexedAccess、exactOptionalPropertyTypes、verbatimModuleSyntax、noUncheckedSideEffectImports、noImplicitOverride など）と `@total-typescript/ts-reset`。言語バージョンの設定は ESNext（`module`/`moduleResolution` は Node のモジュール方式として NodeNext）。
- Preact 11.2.0（現行メジャーは10ではなく11）、Signals 2.11.4。
- Vite+（VoidZero）：`vite.config.ts` 1本に Vite、Vitest、Oxlint、Oxfmt、tsdown（`vp pack`）の設定を集約し、`vp run` をタスクランナー、`vp check` をフォーマット＋lint＋型チェックの単一ゲートとする。

## 品質の仕組み

### lint

7カテゴリすべてを `error` にし、型感知 lint に加えて型チェック lint（`typeCheck: true` で本物の TS 診断が lint エラーになる）と `denyWarnings: true` を有効にする。方針は両パッケージ共通であり、逸脱とその理由はすべてここに書く（設定ファイル側には理由を置かない）。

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

複雑さは禁止ではなく予算化する（off ではなく、実効ある複雑さの上限を保つ）：complexity ≤ 20、max-statements ≤ 50、max-lines-per-function ≤ 150、max-lines ≤ 400。

ファイル単位の override は境界が本当に違う場所だけに置く。理由のパターンは次の通り：

- console の解禁（`no-console` off）は、console がそのままユーザーインターフェースである場所だけ：CLI（`src/cli/cli.ts`）、dev サーバのログ（`src/dev/dev.ts`、`src/dev/dev-http.ts` の notes と skipped の報告）。加えて、失敗の受け先自体が例外を投げる二重障害では受け先が残らないため、最後の受け皿として console に残す場所（`src/client/client.ts` の CSR ナビゲーションの fallback、`src/client/form.ts` の onError）。
- 型アサーションの解禁（`typescript/no-unsafe-type-assertion` off）は、形が契約で固定され実行時に検証される動的な境界だけ：生成されたサーババンドルと設定の読み込み（`src/build/build.ts`、`src/dev/dev.ts`、`src/server/server.ts`、`src/server/bun.ts`）、発見専用エントリを束ねたモジュール（`src/build/build-helpers.ts`）、@jsquash コーデックの default export（`src/build/image-codecs.ts`）、実行時に `isTransformer` で検証するアプリ提供の変換器（`src/build/image-generation.ts`）、Node の http サーバが必ず設定する値（`src/dev/dev-http.ts`）、実行時に検証してから異種のコンポーネントへ渡るハイドレーションのペイロード（`src/client/client.ts`）、宣言から導いた型と実行時の素の変換の接続点（`src/client/api-client.ts`）。
- `typescript/non-nullable-type-assertion-style` の解禁：「!」はプロジェクト全体で禁止されているため、表明が必要な境界では `as` の形を使う（`src/dev/dev.ts`、`src/server/server.ts`、`src/dev/dev-http.ts`）。
- `no-await-in-loop` の解禁は、順序が契約である逐次処理だけ：応答本体のストリーミング書き込み（`src/server/server.ts`、`src/dev/dev-http.ts`）、静的候補の順序付き解決（`src/server/cloudflare.ts`）、ディレクトリ走査の決定的な順序（`src/build/build-helpers.ts`）、作業ディレクトリを共有する Vite ビルド（`src/build/build.ts`）。
- `src/serializer.ts` の `unicorn/no-useless-undefined` off：decode は値 undefined を明示的に返さなければならず、ルールが求める裸の return は consistent-return が禁じる。
- `src/client/api-client.ts` の `max-classes-per-file` off：ApiError と ValidationError の継承関係そのものがこのモジュールの主題であり、2クラスを1ファイルに置く。
- `src/build/build.ts`、`src/build/server-entry.ts`、`src/build/entry-sources.ts` の `no-template-curly-in-string` off：生成されるエントリのソースには `${...}` のリテラルコードが含まれる。
- `src/routing/manifest.ts` の `new-cap` 例外：API ルートの契約が HTTP メソッド名（GET 等）を大文字の名前付き export とするため、例外をメソッド名だけに限る。
- テストとベンチの override は unsafe-* 系の緩和や明示的な型注釈の省略などに加え、検証対象そのものが理由になるものを含む：入力のないエンドポイントの呼び出し型が空の型になること自体を検証するテスト（`test/api-client.test.ts` の `typescript/no-generated-empty-object-type` off）、serializer のテストが意図的に `undefined` を round-trip すること（`no-useless-undefined` off）。

### テストとカバレッジ

lines/functions/branches/statements の100%が `vite.config.ts` のハードゲート。除外は次の5件のみ（いずれもカバーすべき実行時コードを含まない）：`src/index.ts` と `src/internal.ts`（再 export だけの barrel）、`src/ts-reset.d.ts` と `src/routing/middleware.ts`（型のみ）、`src/cli/cli-entry.ts`（プロセスエントリのシム。単体テストではなく、ビルドされた bin 経由の example ビルドでエンドツーエンドに検証される）。

テストはモジュールごとの単体テスト、serializer の fast-check 性質テスト、クライアント loader の happy-dom テスト、fixture アプリをビルドする統合テスト、dev サーバとランタイムサーバを実際に立てるテスト。Cloudflare アダプタには ASSETS バインディングを模した単体テストと、同じ fixture アプリを Node アダプタと Workers アダプタの両方に通して応答を比べるパリティテストがある。fixture のビルドはテストごとにツリー内のコピーを作って実行する（共有 fixture のその場ビルドは並列実行で競合するため）。変異テスト（mutator）は常時ゲートには入れず、利用者の指示があったときにだけ実施する運用である（テスト100%と形式検証は常時必須）。また、リポジトリ直下の `site/` で、この文書を正本として kamski 自身でドキュメントサイトをビルドし、ドッグフーディングとしている（サイトのページはこのファイルから生成され、コミットしない）。節の見出しから URL スラッグへの対応は `site/prepare.mjs` だけが持ち、対応のない節が増えると生成は止まる（冒頭部は目次ページになる）。

### 証明

`proofs/` に Lean のモデルと `decodeF_encode` の証明がある。主張はモデルの性質までで、TS 実装そのものの証明ではない。公理は `propext` と `Quot.sound` のみ（sorry なし）。詳細は `proofs/README.md`。

### ベンチマーク

フレームワークのホットパス（router、serializer、render）を mitata で計測する。計測方法は各パッケージの `bench/README.md`、現在の特性と数値は docs/performance.md。計測が設計に返る例：`createRouter` はパターンを事前にパースする（router.match、45ルート：約30µs → 約2µs）。

## 現在の制限

現在の制限に加えて、方針として作らないと決めたものもここに明記する。

- ランタイムのアダプタは Node、Cloudflare Workers、Bun である。Workers でも統合ハンドラはそのまま動く。`env` のバインディングはサーバ設定ファイル（`createCtx`）にだけ渡し、利用者コード（ページ・load・island・middleware）へは公開しない。これは未実装ではなく方針であり、公開はしない。ctx とメモリ実装の状態（セッション保存、ページキャッシュ）は isolate を跨がない。デプロイはフレームワークの範囲外で、生成した `.kamski/cloudflare/` を wrangler 等で行う。静的ビルドの出力は SSG が基本で、`prerender = false` のルートはスキップして報告される。Bun アダプタの起動入口（`startBunServer`）は SSG ビルドまで含み、ビルドは Vite（Node 向けツール）をそのランタイムの Node 互換機能の上で回す。実機スモーク（Bun 1.4.5）ではビルド込みの起動と配信の両方が動くことを確認したが、保証の中心は配信であり、ビルドが通るかはランタイムの Node 互換の範囲に依存する（通らなければ Node でビルドした成果物をハンドラで配信する）。
- HMR は island のクライアントモジュールだけが対象である。ページと layout の編集はフルリロードで反映され、HMR が適用できない場合はフルリロードに落ちる。また、`useSignal` の値は prefresh の更新で初期値に戻る（Vite + prefresh の通常の挙動）。
- island の children は静的コンテンツのみであり、名前付き slots は必要になるまで作らない。
- `_middleware` は routes/ 直下のものだけがランタイムで適用される。入れ子 middleware は作らない。バックエンドに middleware はない。
- ページコンポーネントは同期の純粋な関数でなければならず、非同期ページは作らない（非同期なのは load と `AsyncBoundary` のタスクの中だけ）。ISR は持たない。ストリーミング SSR の差し替えはインラインスクリプト依存であり、CSP の nonce 対応は持たない。
- Markdown ページは静的パターンのみで、動的パターンはビルドエラーになる。動的 Markdown は作らない。MDX はない。
- 名前付きスロットの回収はページが返すツリーの最上位だけであり、layout がある場合はページコンポーネントを直接呼ぶため、ページは props のみで決まる純粋な関数である必要がある。
- sitemap は `site` 設定時のみ、プリレンダリングされたパスだけを対象に生成する（実行時ページは含めない）。RSS はビルド時（と dev の再ビルド時）の生成のみで、実行時に描く経路は作らない。画像の最適化もビルド時のみで、対応形式は PNG／JPEG／WebP に限る（AVIF は扱わない。変種の形式は WebP と元形式だけであり、拡大はしない）。
- Lean の証明は形式のモデルについてのもので、TS コードについてのものではない。
- ベンチマークは単一マシンの開発時数値で、CI ゲートではない。
