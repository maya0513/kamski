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
export interface LoadContext {
  params: Record<string, string>;
  request: Request;
  ctx: unknown;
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

/** ページモジュールが export する load 関数の形。 */
export type LoadFunction = (context: LoadContext) => Promise<LoadResult> | LoadResult;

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
 * request）を含んではならない（ページの props で上書きされる側に
 * なるため、黙って消える値を作らない）。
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
  if ("params" in value || "request" in value) {
    throw new Error(
      `load for ${pattern} must not return the reserved keys "params" or "request" in props`,
    );
  }
  return { kind: "props", props: value };
}
