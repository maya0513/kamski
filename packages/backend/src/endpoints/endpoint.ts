import { parsePath, type Segment } from "../routing/path.ts";
import {
  assertCoercePlacement,
  assertFilePlacement,
  assertParamsDeclaration,
  assertSseDeclaration,
  describeRequirementProblem,
  requirementDependenciesProblem,
} from "./declaration-checks.ts";
import type { Infer, Schema } from "../validation/schema.ts";
import type { Requirement, ResolvedValues } from "./requirements.ts";

export { requirement } from "./requirements.ts";
export type { Requirement, RequirementResult, ResolvedValues } from "./requirements.ts";

declare const validatedBrand: unique symbol;

export type Validated<T> = T & { readonly [validatedBrand]: true };

export type Method = "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";

export interface MultipartBody<S extends Schema<unknown>> {
  readonly kamskiMultipart: true;
  readonly schema: S;
}

export function multipart<S extends Schema<unknown>>(schema: S): MultipartBody<S> {
  return { kamskiMultipart: true, schema };
}

export function isMultipartBody(value: unknown): value is MultipartBody<Schema<unknown>> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kamskiMultipart?: unknown }).kamskiMultipart === true
  );
}

const rawOutputBrand: unique symbol = Symbol("kamski.backend.rawOutput");

export interface RawOutput {
  readonly [rawOutputBrand]: true;
  readonly contentType: string;
}

export function raw(contentType: string): RawOutput {
  return { [rawOutputBrand]: true, contentType };
}

export function isRawOutput(value: unknown): value is RawOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [rawOutputBrand]?: unknown })[rawOutputBrand] === true
  );
}

const sseOutputBrand: unique symbol = Symbol("kamski.backend.sseOutput");

export interface SseOutput<
  E extends Record<string, Schema<unknown>> = Record<string, Schema<unknown>>,
> {
  readonly [sseOutputBrand]: true;
  readonly contentType: "text/event-stream";
  readonly events: E;
}

export function sse<E extends Record<string, Schema<unknown>>>(events: E): SseOutput<E> {
  return { [sseOutputBrand]: true, contentType: "text/event-stream", events };
}

export function isSseOutput(value: unknown): value is SseOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [sseOutputBrand]?: unknown })[sseOutputBrand] === true
  );
}

export type SseEventOf<E extends Record<string, Schema<unknown>>> = {
  [K in keyof E & string]: {
    data: Infer<E[K]>;
    event: K;
    id?: string;
    retry?: number;
  };
}[keyof E & string];

export interface InputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  body?: Schema<unknown> | MultipartBody<Schema<unknown>>;
}

type SchemaOutput<X> =
  NonNullable<X> extends Schema<infer T>
    ? T
    : NonNullable<X> extends MultipartBody<Schema<infer T>>
      ? T
      : unknown;

type SchemaInput<X> =
  NonNullable<X> extends MultipartBody<infer S>
    ? SchemaInput<S>
    : NonNullable<X> extends { readonly _input?: infer I }
      ? unknown extends I
        ? SchemaOutput<X>
        : I
      : SchemaOutput<X>;

type SchemaOutputAt<S extends InputSpec, K extends "params" | "query" | "body"> = K extends keyof S
  ? SchemaOutput<S[K]>
  : unknown;

export interface InputOf<S extends InputSpec> {
  params: Validated<SchemaOutputAt<S, "params">>;
  query: Validated<SchemaOutputAt<S, "query">>;
  body: Validated<SchemaOutputAt<S, "body">>;
}

export type EndpointCallInput<E> =
  E extends Endpoint<infer S, infer _O>
    ? {
        [K in keyof S as unknown extends SchemaInput<S[K]> ? never : K]: SchemaInput<S[K]>;
      }
    : never;

export type EndpointCallOutput<E> = E extends Endpoint<infer _S, infer O> ? O : never;

const queuedSetCookies = new WeakMap<Request, string[]>();

export function queueResponseSetCookie(request: Request, setCookie: string): void {
  const queued = queuedSetCookies.get(request);
  if (queued === undefined) {
    queuedSetCookies.set(request, [setCookie]);
  } else {
    queued.push(setCookie);
  }
}

export function takeQueuedSetCookies(request: Request): readonly string[] {
  const queued = queuedSetCookies.get(request) ?? [];
  queuedSetCookies.delete(request);
  return queued;
}

const withResponseBrand: unique symbol = Symbol("kamski.backend.withResponse");

export interface ResponseExtras {
  headers?: Readonly<Record<string, string>>;
  setCookie?: string | readonly string[];
}

export interface WithResponse<O> {
  readonly [withResponseBrand]: true;
  readonly value: O;
  readonly headers: Readonly<Record<string, string>>;
  readonly setCookies: readonly string[];
}

export function withResponse<O>(value: O, extras: ResponseExtras = {}): WithResponse<O> {
  const setCookies: string[] = [];
  if (typeof extras.setCookie === "string") {
    setCookies.push(extras.setCookie);
  } else if (extras.setCookie !== undefined) {
    setCookies.push(...extras.setCookie);
  }
  return {
    [withResponseBrand]: true,
    headers: extras.headers ?? {},
    setCookies,
    value,
  };
}

export function isWithResponse(value: unknown): value is WithResponse<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [withResponseBrand]?: unknown })[withResponseBrand] === true
  );
}

export interface EndpointOptions<
  S extends InputSpec,
  O,
  R extends readonly Requirement<unknown, never>[],
> {
  method: Method;
  path: string;
  input?: S;
  output: Schema<O> | RawOutput;
  auth: "public" | { requires: R };
}

export interface SseEndpointOptions<
  S extends InputSpec,
  E extends Record<string, Schema<unknown>>,
  R extends readonly Requirement<unknown, never>[],
> {
  method: Method;
  path: string;
  input?: S;
  output: SseOutput<E>;
  auth: "public" | { requires: R };
}

export type RuntimeAccess =
  | { kind: "public" }
  | { kind: "required"; requires: readonly Requirement<unknown, unknown>[] };

export interface RuntimeInputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  body?: Schema<unknown> | MultipartBody<Schema<unknown>>;
}

export interface EndpointInput {
  params: unknown;
  query: unknown;
  body: unknown;
}

const endpointBrand: unique symbol = Symbol("kamski.backend.endpoint");

export interface Endpoint<S extends InputSpec = InputSpec, O = unknown> {
  readonly [endpointBrand]: true;
  readonly __types?: { input: S; output: O };
  readonly method: Method;
  readonly path: string;
  readonly segments: readonly Segment[];
  readonly input: RuntimeInputSpec;
  readonly output: Schema<unknown> | RawOutput | SseOutput;
  readonly access: RuntimeAccess;
  handler(input: EndpointInput, ctx: unknown, resolved: readonly unknown[]): Promise<unknown>;
}

export {
  bodyFieldShapes,
  describeParamsProblem,
  describeRequirementProblem,
  hasUndescribedBody,
  paramsDeclarationProblem,
  requirementDependenciesProblem,
  type BodyFieldShape,
  type ParamsDeclarationProblem,
  type RequirementDependencyProblem,
} from "./declaration-checks.ts";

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

function assertDeclaration(options: unknown): void {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("endpoint options must be an object");
  }
  const declared = options as Record<string, unknown>;
  if (typeof declared.method !== "string" || !METHODS.has(declared.method)) {
    throw new TypeError(`endpoint method is invalid: ${String(declared.method)}`);
  }
  if (typeof declared.path !== "string") {
    throw new TypeError("endpoint path must be a string");
  }
  const output = declared.output as { run?: unknown } | undefined;
  if (
    output === undefined ||
    (typeof output.run !== "function" && !isRawOutput(output) && !isSseOutput(output))
  ) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} must declare an output schema, a raw output, or an sse output`,
    );
  }
  const authValue: unknown = declared.auth;
  const authIsValid =
    authValue === "public" ||
    (typeof authValue === "object" &&
      authValue !== null &&
      Array.isArray((authValue as { requires?: unknown }).requires));
  if (!authIsValid) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} must declare auth: "public" or { requires: [...] } (default is deny)`,
    );
  }
  const requiresValue = (authValue as { requires?: unknown } | null)?.requires;
  if (Array.isArray(requiresValue) && requiresValue.length === 0) {
    throw new TypeError(
      `endpoint ${declared.method} ${declared.path} declares auth with an empty requires list: declare at least one requirement, or use "public"`,
    );
  }
}

export function endpoint<
  S extends InputSpec,
  E extends Record<string, Schema<unknown>>,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
>(
  options: SseEndpointOptions<S, E, R>,
  handler: (
    input: InputOf<S>,
    ctx: Readonly<Ctx>,
    resolved: ResolvedValues<R>,
  ) => AsyncIterable<SseEventOf<E>> | Promise<AsyncIterable<SseEventOf<E>>>,
): Endpoint<S, SseOutput<E>>;
export function endpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
>(
  options: EndpointOptions<S, O, R>,
  handler: (
    input: InputOf<S>,
    ctx: Readonly<Ctx>,
    resolved: ResolvedValues<R>,
  ) => Promise<O | Response | WithResponse<O>> | O | Response | WithResponse<O>,
): Endpoint<S, O>;
export function endpoint(
  options:
    | EndpointOptions<InputSpec, unknown, readonly Requirement<unknown, never>[]>
    | SseEndpointOptions<
        InputSpec,
        Record<string, Schema<unknown>>,
        readonly Requirement<unknown, never>[]
      >,
  handler: (...args: never[]) => unknown,
): Endpoint {
  const callHandler = handler as (
    input: EndpointInput,
    ctx: unknown,
    resolved: readonly unknown[],
  ) => unknown;
  assertDeclaration(options);
  assertFilePlacement("params", options.input?.params, options);
  assertFilePlacement("query", options.input?.query, options);
  const bodyOption = options.input?.body,
    bodySchema = isMultipartBody(bodyOption) ? bodyOption.schema : bodyOption;
  if (!isMultipartBody(bodyOption)) {
    assertCoercePlacement("body", bodySchema, options);
    assertFilePlacement("body", bodySchema, options);
  }
  if (isSseOutput(options.output)) {
    assertSseDeclaration(options.output, options);
  } else if (!isRawOutput(options.output)) {
    assertCoercePlacement("output", options.output, options);
  }
  const segments = parsePath(options.path);
  assertParamsDeclaration(segments, options.input?.params, options);
  const access: RuntimeAccess =
    options.auth === "public"
      ? { kind: "public" }
      : { kind: "required", requires: options.auth.requires };
  if (access.kind === "required") {
    const problem = requirementDependenciesProblem(access.requires);
    if (problem !== null) {
      throw new TypeError(
        `endpoint ${options.method} ${options.path} ${describeRequirementProblem(problem)}`,
      );
    }
  }
  return {
    [endpointBrand]: true,
    access,
    handler: async (
      input: EndpointInput,
      ctx: unknown,
      resolved: readonly unknown[],
    ): Promise<unknown> => {
      const value = await callHandler(input, ctx, resolved);
      return value;
    },
    input: options.input ?? {},
    method: options.method,
    output: options.output,
    path: options.path,
    segments,
  };
}

export function json(status: number, value: unknown): Response {
  return Response.json(value ?? null, { status });
}
