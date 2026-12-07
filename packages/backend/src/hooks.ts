/**
 * 観測フック：要求・応答・例外の通知専用の部品。
 *
 * 実装はこのファイルが唯一の正本であり、dispatcher（backend）と
 * 統合ランタイム（frontend の runtime）の両方がここを使う。
 * フックの形（DispatchHooks）は両者で共通である：アプリが
 * kamski.server.ts から export した hooks が、エンドポイントの
 * 要求では dispatcher から、それ以外ではランタイムから呼ばれる。
 *
 * フックは処理を変えられない。戻り値は void であり、渡すのは
 * 凍結したスナップショット（ヘッダは複製）だけであるため、
 * フック側から要求や応答を書き換える経路はない。フックの例外は
 * 握りつぶす（観測が本体の処理を倒さない）。
 */

/** 要求のスナップショット。ヘッダは複製であり、元の Request とは独立している。 */
export interface RequestSnapshot {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
}

/** 応答のスナップショット。ヘッダは複製であり、元の Response とは独立している。 */
export interface ResponseSnapshot {
  readonly status: number;
  readonly headers: Headers;
}

/** 観測フック（dispatcher とランタイムで共通）。すべて任意で、戻り値はない。 */
export interface DispatchHooks {
  onRequest?(request: RequestSnapshot): void;
  onResponse?(response: ResponseSnapshot, request: RequestSnapshot): void;
  onError?(error: unknown, request: RequestSnapshot): void;
}

/**
 * フックに実際のコールバックが1つでもあるか。空のフックオブジェクトが
 * 渡されただけなら、スナップショット（ヘッダの複製）を作る価値がない
 * ため、呼び出し側はこれを見て生成自体を省く。
 */
export function hasHookCallbacks(hooks: DispatchHooks): boolean {
  return (
    hooks.onRequest !== undefined || hooks.onResponse !== undefined || hooks.onError !== undefined
  );
}

/** 要求のスナップショットを作る（凍結済み、ヘッダは複製）。 */
export function requestSnapshot(request: Request): RequestSnapshot {
  return Object.freeze({
    headers: new Headers(request.headers),
    method: request.method,
    url: request.url,
  });
}

/** 応答のスナップショットを作る（凍結済み、ヘッダは複製）。 */
export function responseSnapshot(response: Response): ResponseSnapshot {
  return Object.freeze({ headers: new Headers(response.headers), status: response.status });
}

/** フックの例外を握りつぶして呼ぶ（観測は本体を倒さない）。 */
function safely(call: () => void): void {
  try {
    call();
  } catch {
    // 観測フックの例外は握りつぶす。
  }
}

export function notifyRequest(hooks: DispatchHooks, snapshot: RequestSnapshot): void {
  safely(() => {
    hooks.onRequest?.(snapshot);
  });
}

export function notifyResponse(
  hooks: DispatchHooks,
  snapshot: RequestSnapshot,
  response: Response,
): void {
  safely(() => {
    hooks.onResponse?.(responseSnapshot(response), snapshot);
  });
}

export function notifyError(hooks: DispatchHooks, snapshot: RequestSnapshot, error: unknown): void {
  safely(() => {
    hooks.onError?.(error, snapshot);
  });
}
