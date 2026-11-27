/**
 * ランタイム専用の契約：_middleware と api のランタイム実行。
 * 静的ビルド（manifest.ts の executeApiRoute）とは分け、こちらは
 * Response をそのまま使うサーバ層のためのものだけを持つ。
 */
import type { ApiContext, ApiModule } from "./manifest.ts";

/**
 * _middleware の契約（Fresh 流）。routes/ 直下の _middleware の
 * default export がこの型の関数になる。リクエストと next を受け取り、
 * next を呼ばずに Response を返せば短絡し、next の戻りの Response の
 * headers を書き換えて返してもよい。ページへ値を渡す仕組みは持たない
 * （データの出所は1つのまま）。適用されるのはランタイムだけで、
 * 静的ビルドは _middleware を分類するが適用しない。
 */
export type Middleware = (
  request: Request,
  next: () => Promise<Response>,
) => Promise<Response> | Response;

type ApiHandler = (context: ApiContext) => Promise<Response> | Response;

function isApiHandler(value: unknown): value is ApiHandler {
  return typeof value === "function";
}

/**
 * API ルートをランタイムとして実行する（サーバ層用）。リクエストの
 * メソッドに対応する export を呼び、Response は status・headers・
 * body のすべてをそのまま使う（静的実行との違い）。対応するメソッドの
 * export がなければ null を返す。prerender の値は見ない：api の
 * prerender = false は「ランタイムが実行する」という指定そのものである。
 */
export async function executeRuntimeApi(
  mod: ApiModule,
  pattern: string,
  concrete: { params: Record<string, string>; request: Request },
): Promise<Response | null> {
  const { request } = concrete,
    handler: unknown = Reflect.get(mod, request.method);
  if (!isApiHandler(handler)) {
    return null;
  }
  const response: unknown = await handler({ params: concrete.params, request });
  if (!(response instanceof Response)) {
    throw new TypeError(
      `api route ${pattern} (${request.url}): ${request.method} must return a Response`,
    );
  }
  return response;
}
