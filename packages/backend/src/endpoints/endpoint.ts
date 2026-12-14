import {
  isMultipartBody,
  isRawOutput,
  isSseOutput,
  type MultipartBody,
  parsePath,
  type RawOutput,
  type Schema,
  type Segment,
  type SseErrorData,
  type SseEventOf,
  type SseOutput,
  type WithResponse,
} from "@kamski-js/core";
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
} from "@kamski-js/core";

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
  const { declaredStatus, declaredErrors, declaredResponseHeaders } = assertOutputAndResponses(
      options,
      context,
    ),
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
    responseHeaders: normalizedResponseHeaders(declaredResponseHeaders),
    method: options.method,
    output: options.output,
    path: options.path,
    status: declaredStatus ?? 200,
    segments: Object.freeze([...segments]),
  });
}
