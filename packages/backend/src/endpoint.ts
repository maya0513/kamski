/**
 * エンドポイントの宣言と requirement の枠。
 *
 * エンドポイントは、コードの中で method と path を含めて宣言する
 * （ファイルの配置に意味は持たせない）。宣言の要点は4つ：
 *
 * - input（params / query / body の検証）は任意、output（応答の
 *   検証）は必須。ハンドラが返した値は必ず output で検査する。
 * - auth の指定は必須。公開するものは "public" を明示し、認証が
 *   要るものは requirement の列を宣言する。指定のないエンド
 *   ポイントは存在しない、という規則を定義時に強制する
 *   （dispatcher と静的な表側でも fail-closed に倒す）。
 * - ハンドラが受け取る input は検証を通った値だけであり、型には
 *   Validated<T> のブランドを付ける（形式証明の段階1：型の規律）。
 * - 依存は2つの現れ方をする。静的な依存（DB 等）は型付き ctx
 *   （第2引数）、リクエスト毎の値（認証ユーザー等）は requirement
 *   の解決値（第3引数）。どちらもハンドラの引数に現れる。
 *
 * 業務エラーは型付きエラー定義ではなく、ハンドラが Response を
 * 直接返すことで表す。例外は dispatcher が 500 にする。
 */
import { parsePath, type Segment } from "./path.ts";
import type { Schema } from "./validator.ts";

declare const validatedBrand: unique symbol;

/** 検証を通った値であることを型に刻んだ印。 */
export type Validated<T> = T & { readonly [validatedBrand]: true };

export type Method = "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";

/** 入力の検証の宣言。ない場所は入力なしとして扱う。 */
export interface InputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  body?: Schema<unknown>;
}

type SchemaOutput<X> = NonNullable<X> extends Schema<infer T> ? T : unknown;

/** ハンドラが受け取る入力。3つの場所とも、検証済みの値だけが入る。 */
export interface InputOf<S extends InputSpec> {
  params: Validated<SchemaOutput<S["params"]>>;
  query: Validated<SchemaOutput<S["query"]>>;
  body: Validated<SchemaOutput<S["body"]>>;
}

/** 値を生む requirement の解決結果。失敗は「返す Response」を伴う。 */
export type RequirementResult<T> = { ok: true; value: T } | { ok: false; response: Response };

/**
 * リクエスト毎の値を生む部品（認証ユーザー等）。解決に失敗したら
 * その場で応答を決めて返す。トークン検証やセッションの方式は
 * この枠の外（利用側の実装）であり、ここでは形だけを固定する。
 */
export interface Requirement<T, Ctx> {
  readonly name: string;
  resolve(request: Request, ctx: Ctx): Promise<RequirementResult<T>>;
}

/** 値を生む部品（requirement）を作る。resolve は同期でもよい。 */
export function requirement<T, Ctx>(
  name: string,
  resolve: (request: Request, ctx: Ctx) => Promise<RequirementResult<T>> | RequirementResult<T>,
): Requirement<T, Ctx> {
  return {
    name,
    resolve: async (request: Request, ctx: Ctx): Promise<RequirementResult<T>> => {
      const result = await resolve(request, ctx);
      return result;
    },
  };
}

/** 宣言した requires の列から、ハンドラの第3引数（解決値のタプル）の型を導く。 */
export type ResolvedValues<R extends readonly Requirement<unknown, never>[]> = {
  [K in keyof R]: R[K] extends Requirement<infer T, never> ? T : never;
};

/** エンドポイントの宣言。auth と output は必須（型でも実行時でも）。 */
export interface EndpointOptions<
  S extends InputSpec,
  O,
  R extends readonly Requirement<unknown, never>[],
> {
  method: Method;
  path: string;
  input?: S;
  output: Schema<O>;
  auth: "public" | { requires: R };
}

/** 実行時に dispatcher が見るアクセスの形。 */
export type RuntimeAccess =
  | { kind: "public" }
  | { kind: "required"; requires: readonly Requirement<unknown, unknown>[] };

/** 実行時に dispatcher が見る入力宣言（型は消去済み）。 */
export interface RuntimeInputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  body?: Schema<unknown>;
}

/** 実行時に組み立ててハンドラへ渡す入力（値は検証済み）。 */
export interface EndpointInput {
  params: unknown;
  query: unknown;
  body: unknown;
}

const endpointBrand: unique symbol = Symbol("kamski.backend.endpoint");

/** 宣言済みエンドポイント。dispatcher と静的な表はこの形だけを見る。 */
export interface Endpoint {
  readonly [endpointBrand]: true;
  readonly method: Method;
  readonly path: string;
  readonly segments: readonly Segment[];
  readonly input: RuntimeInputSpec;
  readonly output: Schema<unknown>;
  readonly access: RuntimeAccess;
  handler(input: EndpointInput, ctx: unknown, resolved: readonly unknown[]): Promise<unknown>;
}

/** 値が宣言済みエンドポイントかどうか（ビルド時の発見で使う）。 */
export function isEndpoint(value: unknown): value is Endpoint {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<PropertyKey, unknown>)[endpointBrand] === true
  );
}

const METHODS: ReadonlySet<string> = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
]);

/**
 * 宣言の形を実行時に検査する。型を通らない経路（素の JS や表明）
 * でも、auth の指定漏れや output の欠落を定義の瞬間に落とすため。
 */
function assertDeclaration(options: unknown): void {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("endpoint options must be an object");
  }
  const raw = options as Record<string, unknown>;
  if (typeof raw.method !== "string" || !METHODS.has(raw.method)) {
    throw new TypeError(`endpoint method is invalid: ${String(raw.method)}`);
  }
  if (typeof raw.path !== "string") {
    throw new TypeError("endpoint path must be a string");
  }
  const output = raw.output as { run?: unknown } | undefined;
  if (output === undefined || typeof output.run !== "function") {
    throw new TypeError(`endpoint ${raw.method} ${raw.path} must declare an output schema`);
  }
  const authValue: unknown = raw.auth;
  const authIsValid =
    authValue === "public" ||
    (typeof authValue === "object" &&
      authValue !== null &&
      Array.isArray((authValue as { requires?: unknown }).requires));
  if (!authIsValid) {
    throw new TypeError(
      `endpoint ${raw.method} ${raw.path} must declare auth: "public" or { requires: [...] } (default is deny)`,
    );
  }
}

/**
 * エンドポイントを宣言する。書き味：
 *
 *   export default endpoint(
 *     { method: "GET", path: "/users/[id]", input: { params }, output, auth: { requires: [authUser] } },
 *     async (input, ctx, [user]) => { ... },
 *   );
 *
 * ハンドラは output に合う値を返すか、業務エラーとして Response
 * を直接返す。型の消去はこの関数の中の1点だけで起きる：
 * dispatcher が検証を通した input を組み立て、requirement を
 * 解決することが契約であり、その保証の上に立つ。
 */
export function endpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
>(
  options: EndpointOptions<S, O, R>,
  handler: (
    input: InputOf<S>,
    ctx: Ctx,
    resolved: ResolvedValues<R>,
  ) => Promise<O | Response> | O | Response,
): Endpoint {
  assertDeclaration(options);
  const segments = parsePath(options.path);
  const access: RuntimeAccess =
    options.auth === "public"
      ? { kind: "public" }
      : { kind: "required", requires: options.auth.requires };
  return {
    [endpointBrand]: true,
    access,
    handler: async (
      input: EndpointInput,
      ctx: unknown,
      resolved: readonly unknown[],
    ): Promise<unknown> => {
      const value = await handler(input as InputOf<S>, ctx as Ctx, resolved as ResolvedValues<R>);
      return value;
    },
    input: options.input ?? {},
    method: options.method,
    output: options.output,
    path: options.path,
    segments,
  };
}

/** 値を JSON の Response にする。ハンドラと dispatcher の共用品。 */
export function json(status: number, value: unknown): Response {
  return Response.json(value ?? null, { status });
}
