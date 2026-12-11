import { parsePath, type Segment } from "../routing/path.ts";
import {
  assertCoercePlacement,
  assertFilePlacement,
  assertParamsDeclaration,
  assertSseDeclaration,
  declarationProblemMessage,
  describedSchema,
  endpointContext,
  requirementDependenciesProblem,
} from "./declaration-checks.ts";
import type { Schema } from "../validation/schema.ts";
import {
  isMultipartBody,
  isRawOutput,
  isSseOutput,
  type MultipartBody,
  type RawOutput,
  type SseEventOf,
  type SseOutput,
  type WithResponse,
} from "./outputs.ts";
import type { Requirement, ResolvedValues } from "./requirements.ts";

export {
  isMultipartBody,
  isRawOutput,
  isSseOutput,
  isWithResponse,
  multipart,
  raw,
  sse,
  withResponse,
  type MultipartBody,
  type RawOutput,
  type ResponseExtras,
  type SseEventOf,
  type SseOutput,
  type WithResponse,
} from "./outputs.ts";

export { requirement } from "./requirements.ts";
export type { Requirement, RequirementResult, ResolvedValues } from "./requirements.ts";

declare const validatedBrand: unique symbol;

export type Validated<T> = T & { readonly [validatedBrand]: true };

export type Method = "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";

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
  handler(input: EndpointInput, ctx: unknown, resolved: readonly unknown[]): unknown;
}

export {
  bodyFieldShapes,
  declarationProblemMessage,
  endpointContext,
  hasUndescribedBody,
  paramsDeclarationProblem,
  requirementDependenciesProblem,
  type BodyFieldShape,
  type DeclarationProblem,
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
  const context = endpointContext(options.method, options.path);
  assertFilePlacement("params", options.input?.params?.description, context);
  if (options.input?.query !== undefined) {
    const queryDescription = describedSchema("its query schema", options.input.query, context);
    assertFilePlacement("query", queryDescription, context);
  }
  const bodyOption = options.input?.body,
    bodySchema = isMultipartBody(bodyOption) ? bodyOption.schema : bodyOption;
  if (!isMultipartBody(bodyOption) && bodySchema !== undefined) {
    const bodyDescription = describedSchema("its JSON body schema", bodySchema, context);
    assertCoercePlacement("body", bodyDescription, context);
    assertFilePlacement("body", bodyDescription, context);
  }
  if (isSseOutput(options.output)) {
    assertSseDeclaration(options.output, options.method, context);
  } else if (!isRawOutput(options.output)) {
    const outputDescription = describedSchema("its output schema", options.output, context);
    assertCoercePlacement("output", outputDescription, context);
  }
  const segments = parsePath(options.path);
  assertParamsDeclaration(segments, options.input?.params, context);
  const access: RuntimeAccess =
    options.auth === "public"
      ? Object.freeze({ kind: "public" as const })
      : Object.freeze({
          kind: "required" as const,
          requires: Object.freeze([...options.auth.requires]),
        });
  if (
    access.kind === "required" &&
    !["GET", "HEAD", "OPTIONS"].includes(options.method) &&
    access.requires.some((req) => req.kamskiKind === "session") &&
    !access.requires.some((req) => req.kamskiKind === "csrf")
  ) {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} uses a session requirement on a state-changing method without a CSRF requirement`,
    );
  }
  if (access.kind === "required") {
    const problem = requirementDependenciesProblem(access.requires);
    if (problem !== null) {
      throw new TypeError(declarationProblemMessage(problem, context));
    }
  }
  return Object.freeze({
    [endpointBrand]: true as const,
    access,
    handler: callHandler,
    input: Object.freeze({ ...options.input }),
    method: options.method,
    output: options.output,
    path: options.path,
    segments: Object.freeze([...segments]),
  });
}

export function json(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value ?? null), {
    headers: { "content-type": "application/json" },
    status,
  });
}
