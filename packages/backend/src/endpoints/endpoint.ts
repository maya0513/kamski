import { parsePath, type Segment } from "../routing/path.ts";
import {
  assertCoercePlacement,
  assertDeclaredResponses,
  assertFilePlacement,
  assertRequirementOpenApi,
  assertHeadersDeclaration,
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
  type SseErrorData,
  type SseEventOf,
  type SseOutput,
  type WithResponse,
} from "./outputs.ts";
import type { DeclaredResponses, Requirement, ResolvedValues } from "./requirements.ts";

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
  type SseErrorData,
  type SseEventOf,
  type SseOptions,
  type SseOutput,
  type WithResponse,
} from "./outputs.ts";

export { json } from "./json.ts";
export { defineRequirement } from "./requirements.ts";
export type {
  DeclaredResponse,
  DeclaredResponses,
  Requirement,
  RequirementHeaderParameter,
  RequirementOpenApi,
  RequirementOptions,
  RequirementResult,
  RequirementSecurityScheme,
  ResolvedValues,
} from "./requirements.ts";

declare const validatedBrand: unique symbol;

export type Validated<T> = T & { readonly [validatedBrand]: true };

export type Method = "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";

export interface InputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  headers?: Schema<unknown>;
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

type SchemaOutputAt<
  S extends InputSpec,
  K extends "params" | "query" | "headers" | "body",
> = K extends keyof S ? SchemaOutput<S[K]> : unknown;

export interface InputOf<S extends InputSpec> {
  params: Validated<SchemaOutputAt<S, "params">>;
  query: Validated<SchemaOutputAt<S, "query">>;
  headers: Validated<SchemaOutputAt<S, "headers">>;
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
  status?: number;
  errors?: DeclaredResponses;
  auth: "public" | { requires: R };
}

export interface SseEndpointOptions<
  S extends InputSpec,
  E extends Record<string, Schema<unknown>>,
  R extends readonly Requirement<unknown, never>[],
  Err extends Schema<SseErrorData> | undefined = undefined,
> {
  method: Method;
  path: string;
  input?: S;
  output: SseOutput<E, Err>;
  auth: "public" | { requires: R };
}

export type RuntimeAccess =
  | { kind: "public" }
  | { kind: "required"; requires: readonly Requirement<unknown, unknown>[] };

export interface RuntimeInputSpec {
  params?: Schema<unknown>;
  query?: Schema<unknown>;
  headers?: Schema<unknown>;
  body?: Schema<unknown> | MultipartBody<Schema<unknown>>;
}

export interface EndpointInput {
  params: unknown;
  query: unknown;
  headers: unknown;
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
  readonly status: number;
  readonly errors: DeclaredResponses;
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

const METHODS: ReadonlySet<string> = new Set("DELETE GET HEAD OPTIONS PATCH POST PUT".split(" "));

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

function assertInputDeclarations(
  options:
    | EndpointOptions<InputSpec, unknown, readonly Requirement<unknown, never>[]>
    | SseEndpointOptions<
        InputSpec,
        Record<string, Schema<unknown>>,
        readonly Requirement<unknown, never>[]
      >,
  context: string,
): void {
  assertFilePlacement("params", options.input?.params?.description, context);
  if (options.input?.headers !== undefined) {
    assertHeadersDeclaration(options.input.headers, context);
  }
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
}

function assertOutputAndResponses(
  options:
    | EndpointOptions<InputSpec, unknown, readonly Requirement<unknown, never>[]>
    | SseEndpointOptions<
        InputSpec,
        Record<string, Schema<unknown>>,
        readonly Requirement<unknown, never>[]
      >,
  context: string,
): { declaredStatus: number | undefined; declaredErrors: DeclaredResponses | undefined } {
  const declaredStatus = "status" in options ? options.status : undefined,
    declaredErrors = "errors" in options ? options.errors : undefined;
  if (isSseOutput(options.output)) {
    assertSseDeclaration(options.output, options.method, context);
    if (declaredStatus !== undefined || declaredErrors !== undefined) {
      throw new TypeError(
        `${context} declares status or errors beside sse events: the success status and error responses belong to schema and raw outputs`,
      );
    }
  } else if (!isRawOutput(options.output)) {
    const outputDescription = describedSchema("its output schema", options.output, context);
    assertCoercePlacement("output", outputDescription, context);
  }
  if (
    declaredStatus !== undefined &&
    (!Number.isInteger(declaredStatus) || declaredStatus < 200 || declaredStatus > 299)
  ) {
    throw new TypeError(
      `${context} declares status ${declaredStatus}: the success status is an integer from 200 to 299`,
    );
  }
  assertDeclaredResponses(declaredErrors, "error responses", context);
  return { declaredErrors, declaredStatus };
}

function assertAccessDeclarations(args: {
  access: RuntimeAccess;
  method: string;
  path: string;
  context: string;
}): void {
  const { access, method, path, context } = args;
  if (access.kind !== "required") {
    return;
  }
  if (
    !["GET", "HEAD", "OPTIONS"].includes(method) &&
    access.requires.some((req) => req.kamskiKind === "session") &&
    !access.requires.some((req) => req.kamskiKind === "csrf")
  ) {
    throw new TypeError(
      `endpoint ${method} ${path} uses a session requirement on a state-changing method without a CSRF requirement`,
    );
  }
  for (const req of access.requires) {
    assertRequirementOpenApi(req, context);
  }
  const problem = requirementDependenciesProblem(access.requires);
  if (problem !== null) {
    throw new TypeError(declarationProblemMessage(problem, context));
  }
}

export function defineEndpoint<
  S extends InputSpec,
  E extends Record<string, Schema<unknown>>,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends Schema<SseErrorData> | undefined,
>(
  options: SseEndpointOptions<S, E, R, Err>,
  handler: (
    input: InputOf<S>,
    ctx: Readonly<Ctx>,
    resolved: ResolvedValues<R>,
  ) => AsyncIterable<SseEventOf<E>> | Promise<AsyncIterable<SseEventOf<E>>>,
): Endpoint<S, SseOutput<E, Err>>;
export function defineEndpoint<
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
export function defineEndpoint(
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
  assertInputDeclarations(options, context);
  const { declaredStatus, declaredErrors } = assertOutputAndResponses(options, context),
    segments = parsePath(options.path);
  assertParamsDeclaration(segments, options.input?.params, context);
  const access: RuntimeAccess =
    options.auth === "public"
      ? Object.freeze({ kind: "public" as const })
      : Object.freeze({
          kind: "required" as const,
          requires: Object.freeze([...options.auth.requires]),
        });
  assertAccessDeclarations({ access, context, method: options.method, path: options.path });
  return Object.freeze({
    [endpointBrand]: true as const,
    access,
    handler: callHandler,
    input: Object.freeze({ ...options.input }),
    errors: Object.freeze({ ...declaredErrors }),
    method: options.method,
    output: options.output,
    path: options.path,
    status: declaredStatus ?? 200,
    segments: Object.freeze([...segments]),
  });
}
