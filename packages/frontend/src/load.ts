/**
 * ページの load 契約：サーバ側でのみ実行される非同期のデータ取得を、
 * ページコンポーネント（同期の純粋関数）の手前に置くための部品。
 *
 * データの出所は load の返した props に一本化する（getStaticPaths は
 * パスの列挙だけを担当する）。load は { params, request, ctx } を受け
 * 取り、props（プレーンなオブジェクト）を返す。リダイレクトと 404 は
 * 専用の結果値（redirect() / notFound()）で表し、ページが Response を
 * 直接返す経路は作らない。ctx はアプリのサーバ設定ファイル
 * （kamski.server.ts の createCtx）が用意した共有オブジェクトであり、
 * バックエンドのエンドポイントに渡るものと同じである。
 */

/** Load が受け取る文脈。request はビルド時には具体パスから作られる。 */
export interface LoadContext<Ctx = unknown> {
  params: Record<string, string>;
  request: Request;
  ctx: Ctx;
}

/** Redirect() が返す、リダイレクトを表す専用の結果値。 */
export interface RedirectResult {
  readonly kamskiLoadResult: "redirect";
  readonly url: string;
  readonly status: number;
}

/** NotFound() が返す、404 を表す専用の結果値。 */
export interface NotFoundResult {
  readonly kamskiLoadResult: "notfound";
}

/** Load の戻り値：props か、専用の結果値のどちらか。 */
export type LoadResult = Record<string, unknown> | RedirectResult | NotFoundResult;

/**
 * ページモジュールが export する load 関数の形。
 *
 * Ctx は共有 ctx の型であり、型引数で渡す：`LoadContext<AppCtx>`
 * のように load の引数を注釈すると、ctx がその型で見える
 * （エンドポイントのハンドラが ctx の型を注釈で渡すのと同じ
 * 書き味）。型引数を付けなければ従来通り unknown であり、
 * 生成エントリ側は LoadFunction（Ctx = unknown）として扱う
 * （型の消去はエントリ側の1点で起きる）。
 */
export type LoadFunction<Ctx = unknown> = (
  context: LoadContext<Ctx>,
) => Promise<LoadResult> | LoadResult;

/**
 * ページコンポーネントの props 型を、そのページの load の戻り値から
 * 導く型ヘルパ。load が返す props オブジェクトの型だけを取り出し、
 * 専用の結果値（redirect / notFound）は除く。書き方は足すだけで、
 * 既存の手書き props 型はそのまま使える。
 *
 * 例：`function Page(props: LoadProps<typeof load>) { ... }`
 */
export type LoadProps<F extends LoadFunction<never>> = Exclude<
  Awaited<ReturnType<F>>,
  RedirectResult | NotFoundResult
>;

/**
 * Load ページの明示キャッシュの宣言（prerender = false のページが
 * export する）。既定はキャッシュなしであり、宣言したページだけが
 * ランタイム内のメモリに結果を保持する。認証が絡む要求では宣言が
 * あっても使わない（requestMayUseCache が安全側の規則を持つ）。
 */
export interface PageCacheDeclaration {
  /** 保持期間（秒）。正の有限数でなければならない。 */
  ttl: number;
  /** 無効化のタグ。invalidatePageCache に渡してまとめて消せる。 */
  tags?: string[];
}

/** 検証済みのキャッシュ宣言（生成エントリの内部表現）。 */
export interface NormalizedPageCache {
  ttlMs: number;
  tags: string[];
}

/**
 * キャッシュ宣言を検証して内部表現に変える。不正な宣言は、
 * 起動時（生成エントリの読み込み時）に TypeError で落とす。
 */
export function normalizePageCache(
  pattern: string,
  declaration: PageCacheDeclaration,
): NormalizedPageCache {
  if (
    typeof declaration.ttl !== "number" ||
    !Number.isFinite(declaration.ttl) ||
    declaration.ttl <= 0
  ) {
    throw new TypeError(`cache for ${pattern} must declare a positive finite ttl in seconds`);
  }
  const tags = declaration.tags ?? [];
  if (!Array.isArray(tags)) {
    throw new TypeError(`cache for ${pattern} must declare tags as an array of strings`);
  }
  for (const tag of tags) {
    if (typeof tag !== "string" || tag.length === 0) {
      throw new TypeError(`cache for ${pattern} must use non-empty string tags`);
    }
  }
  return { tags: [...tags], ttlMs: declaration.ttl * 1000 };
}

/** リダイレクトの結果値を作る。status は 3xx でなければならない。 */
export function redirect(url: string, status = 302): RedirectResult {
  if (url.length === 0) {
    throw new TypeError("redirect url must not be empty");
  }
  if (!Number.isInteger(status) || status < 300 || status > 399) {
    throw new TypeError(`redirect status must be a 3xx integer: ${status}`);
  }
  return { kamskiLoadResult: "redirect", status, url };
}

/** 404 の結果値を作る。 */
export function notFound(): NotFoundResult {
  return { kamskiLoadResult: "notfound" };
}

export function isRedirectResult(value: unknown): value is RedirectResult {
  return isPropsObject(value) && value.kamskiLoadResult === "redirect";
}

export function isNotFoundResult(value: unknown): value is NotFoundResult {
  return isPropsObject(value) && value.kamskiLoadResult === "notfound";
}

/** プレーンな props オブジェクトかどうか（null と配列を除く）。 */
export function isPropsObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 生成エントリが load の戻り値を解釈した結果。 */
export type LoadOutcome =
  | { kind: "props"; props: Record<string, unknown> }
  | { kind: "redirect"; url: string; status: number }
  | { kind: "notfound" };

/**
 * Load の戻り値を検証して LoadOutcome に変える。props はプレーンな
 * オブジェクトでなければならず、フレームワークの予約キー（params /
 * request / kamskiLoadResult）を含んではならない（ページの props で
 * 上書きされる側になるため、黙って消える値を作らない。
 * kamskiLoadResult は結果値の目印そのものでもある）。
 */
export function resolveLoadOutcome(pattern: string, value: unknown): LoadOutcome {
  if (isRedirectResult(value)) {
    return { kind: "redirect", status: value.status, url: value.url };
  }
  if (isNotFoundResult(value)) {
    return { kind: "notfound" };
  }
  if (!isPropsObject(value)) {
    throw new TypeError(
      `load for ${pattern} must return a props object, redirect(), or notFound()`,
    );
  }
  if ("params" in value || "request" in value || "kamskiLoadResult" in value) {
    throw new Error(
      `load for ${pattern} must not return the reserved keys "params", "request", or "kamskiLoadResult" in props`,
    );
  }
  return { kind: "props", props: value };
}
