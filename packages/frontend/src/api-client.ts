/**
 * 型付きクライアントの実行時の土台（ブラウザ側）。
 *
 * エンドポイントの宣言（@kamski-js/backend の endpoint()）が正本で
 * あり、ビルドが宣言から `.kamski/client.ts` を生成する。生成コード
 * は宣言の表（キー・method・path）と宣言から導いた型を持ち、HTTP
 * への変換（パスのパラメータ埋め込み、クエリの文字列化、JSON の
 * 送受信、エラーの型付け）はここに集約する。境界はあくまで HTTP
 * であり、サーバ側の関数を直接呼ぶ仕組みは作らない。
 *
 * 失敗の型付け：検証の失敗（400 で { error: "validation_failed",
 * issues }）は ValidationError、それ以外の失敗応答は ApiError と
 * して投げる。どちらも status と応答の body を保持する。
 */

import type { Issue } from "@kamski-js/backend";

/**
 * 検証の失敗1件。形の正本はバックエンドの Issue であり、これは
 * クライアント側で使ってきた名前の別名である（形を二重に
 * 定義しない）。
 */
export type ValidationIssue = Issue;

/** 失敗応答一般。status と、解釈済みの body（JSON か文字列か空）を保持する。 */
export class ApiError extends Error {
  public readonly status: number;
  public readonly body: unknown;

  public constructor(status: number, body: unknown) {
    super(`api request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/** 検証の失敗（400）。issues に項目ごとの失敗が入る。 */
export class ValidationError extends ApiError {
  public readonly issues: ValidationIssue[];

  public constructor(issues: ValidationIssue[], body: unknown) {
    super(400, body);
    this.name = "ValidationError";
    this.issues = issues;
  }
}

type SchemaOutputOf<X> = X extends { readonly _output?: infer T } ? T : unknown;

type SchemaInputOf<X> = X extends { readonly _input?: infer I }
  ? unknown extends I
    ? SchemaOutputOf<X>
    : I
  : SchemaOutputOf<X>;

/**
 * エンドポイント宣言から導く、クライアントが送る入力の型。
 * backend の EndpointCallInput と同じ導出を、宣言の型の形
 * （__types の幻）だけから行う（パッケージ間の型の結合を持たない）。
 */
export type ApiCallInput<E> = E extends { readonly __types?: { input: infer S } }
  ? {
      [K in keyof S as unknown extends SchemaInputOf<S[K]> ? never : K]: SchemaInputOf<S[K]>;
    }
  : Record<string, never>;

/** エンドポイント宣言から導く、クライアントが受け取る出力の型。 */
export type ApiCallOutput<E> = E extends { readonly __types?: { output: infer O } } ? O : unknown;

/** 生成コードが渡す宣言の表の1行。キーは "<METHOD> <path>"。 */
export interface ApiRouteData {
  key: string;
  method: string;
  path: string;
}

/** 実行時の素の入力。型付きの顔（ApiClient）の中側はこの形で扱う。 */
export interface ApiRequestInput {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
}

export type ApiFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  /** 送信先の接頭辞（同一オリジンなら不要）。末尾の "/" はそのままつながる。 */
  baseUrl?: string;
  /** Fetch の差し替え（テスト用）。既定は globalThis.fetch。 */
  fetch?: ApiFetch;
  /** 全リクエストに付けるヘッダ（認証トークン等）。 */
  headers?: Record<string, string>;
}

/** 型付きクライアント。キーは宣言の "<METHOD> <path>" である。 */
export interface ApiClient<Map> {
  request<K extends keyof Map & string>(
    key: K,
    input?: ApiCallInput<Map[K]>,
  ): Promise<ApiCallOutput<Map[K]>>;
}

/**
 * パスとクエリの値の文字列化。スカラー（文字列・数値・真偽値・
 * bigint）だけを許し、それ以外は黙って "[object Object]" に
 * せず TypeError で落とす。クエリの配列は buildUrl が要素ごとに
 * この関数を通して繰り返しのキーへ展開する。
 */
function scalarText(value: unknown, where: string): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  throw new TypeError(`${where} must be a string, number, boolean, or bigint`);
}

function buildUrl(path: string, input: ApiRequestInput): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment.startsWith("[...") && segment.endsWith("]")) {
      const name = segment.slice(4, -1),
        value = input.params?.[name];
      if (value === undefined) {
        throw new Error(`missing param "${name}" for ${path}`);
      }
      // Rest の値は "/" を含み、区切りは保ったまま部分ごとに
      // 符号化する。空文字列は「残りなし」であり、節自体を落とす。
      const text = scalarText(value, `param "${name}"`);
      if (text !== "") {
        segments.push(
          text
            .split("/")
            .map((part) => encodeURIComponent(part))
            .join("/"),
        );
      }
    } else if (segment.startsWith("[") && segment.endsWith("]")) {
      const name = segment.slice(1, -1),
        value = input.params?.[name];
      if (value === undefined) {
        throw new Error(`missing param "${name}" for ${path}`);
      }
      segments.push(encodeURIComponent(scalarText(value, `param "${name}"`)));
    } else {
      segments.push(segment);
    }
  }
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(input.query ?? {})) {
    if (Array.isArray(value)) {
      // 配列として宣言されたクエリ項目は、繰り返しのキーとして送る
      // （サーバ側は配列宣言のキーだけ全値を集める）。
      for (const item of value) {
        if (item !== undefined) {
          query.append(name, scalarText(item, `query "${name}"`));
        }
      }
    } else if (value !== undefined) {
      query.append(name, scalarText(value, `query "${name}"`));
    }
  }
  const qs = query.toString(),
    joined = segments.join("/");
  return qs === "" ? joined : `${joined}?${qs}`;
}

function parseBody(text: string): unknown {
  if (text === "") {
    return undefined;
  }
  try {
    // JSON.parse の結果は、ts-reset により unknown として得られる。
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isValidationFailure(
  body: unknown,
): body is { error: "validation_failed"; issues: ValidationIssue[] } {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return record.error === "validation_failed" && Array.isArray(record.issues);
}

async function readResponse(response: Response): Promise<unknown> {
  const body: unknown = parseBody(await response.text());
  if (response.status === 400 && isValidationFailure(body)) {
    throw new ValidationError(body.issues, body);
  }
  if (!response.ok) {
    throw new ApiError(response.status, body);
  }
  return body;
}

/**
 * 宣言の表から型付きクライアントを作る。生成コード（.kamski/
 * client.ts）が Map の型引数と表を渡す場所であり、利用者が直接
 * 呼ぶこともできる（その場合 Map は自分で宣言する）。
 */
export function createApiClient<Map>(
  routes: readonly ApiRouteData[],
  options?: ApiClientOptions,
): ApiClient<Map> {
  const byKey = new Map<string, ApiRouteData>();
  for (const route of routes) {
    byKey.set(route.key, route);
  }
  const doFetch: ApiFetch =
      options?.fetch ??
      (async (url, init): Promise<Response> => {
        const response = await globalThis.fetch(url, init);
        return response;
      }),
    baseUrl = options?.baseUrl ?? "";
  const client: ApiClient<Map> = {
    request: async <K extends keyof Map & string>(
      key: K,
      input?: ApiCallInput<Map[K]>,
    ): Promise<ApiCallOutput<Map[K]>> => {
      const route = byKey.get(key);
      if (route === undefined) {
        throw new Error(`unknown endpoint key: ${key}`);
      }
      // 型の導出（宣言側）と実行時の素の変換の接続点はここだけである。
      const raw = (input ?? {}) as unknown as ApiRequestInput,
        headers: Record<string, string> = { ...options?.headers },
        init: RequestInit = { headers, method: route.method };
      if (raw.body !== undefined) {
        headers["content-type"] = "application/json";
        init.body = JSON.stringify(raw.body);
      }
      const response = await doFetch(`${baseUrl}${buildUrl(route.path, raw)}`, init);
      return (await readResponse(response)) as ApiCallOutput<Map[K]>;
    },
  };
  return client;
}
