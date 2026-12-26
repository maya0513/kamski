import {
  type CsvOutput,
  type MultipartBody,
  parsePath,
  type RawOutput,
  type Segment,
  type SocketOutput,
  type SseErrorData,
  type SseEventOf,
  type SseOutput,
  type WithResponse,
} from "@kamski-js/core";
import type { Infer, Schema } from "@kamski-js/validation";
import type { ServerSocket } from "../socket.ts";

export type { ServerSocket, SocketTransport } from "../socket.ts";
import { assertParamsDeclaration, endpointContext } from "./declaration-checks.ts";
import {
  normalizedResponseHeaders,
  type NormalizedResponseHeaders,
} from "./declaration-checks-headers.ts";
import {
  assertAccessDeclarations,
  assertDeclaration,
  assertInputDeclarations,
  assertOutputAndResponses,
} from "./endpoint-declaration.ts";

import type {
  DeclaredResponses,
  Requirement,
  ResolvedValues,
  ResponseHeadersDeclaration,
} from "./requirements.ts";
import type {
  AnyEndpointOptions,
  CsvEndpointOptions,
  EndpointOptions,
  SchemaEndpointHandler,
  SocketEndpointOptions,
  SseEndpointOptions,
} from "./endpoint-options.ts";
import type { RateLimitDeclaration, RuntimeRateLimit } from "./rate-limit.ts";
import type {
  IdempotencyDeclaration,
  RuntimeIdempotency,
  WithIdempotencyErrors,
  WithRateLimitErrors,
} from "./idempotency-declaration.ts";

export type { IdempotencyDeclaration, IdempotencyErrors } from "./idempotency-declaration.ts";

export type {
  AnyEndpointOptions,
  CsvEndpointOptions,
  EndpointOptions,
  SocketEndpointOptions,
  SseEndpointOptions,
} from "./endpoint-options.ts";

export {
  csv,
  isCsvOutput,
  isMultipartBody,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  isWithResponse,
  multipart,
  raw,
  socket,
  sse,
  withResponse,
  type CsvColumn,
  type CsvOptions,
  type CsvOutput,
  type CsvValue,
  type MultipartBody,
  type RawOutput,
  type ResponseExtras,
  type SocketMessages,
  type SocketOutput,
  type SseErrorData,
  type SseEventOf,
  type SseOptions,
  type SseOutput,
  type WithResponse,
} from "@kamski-js/core";

export { json } from "./json.ts";
export {
  defineRequirement,
  type DeclaredResponse,
  type DeclaredResponses,
  type ResponseHeaderDeclaration,
  type ResponseHeadersDeclaration,
  type Requirement,
  type RequirementHeaderParameter,
  type RequirementOpenApi,
  type RequirementOptions,
  type RequirementResult,
  type RequirementSecurityScheme,
  type ResolvedValues,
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

export type EndpointHandler = (
  input: EndpointInput,
  ctx: unknown,
  resolved: readonly unknown[],
  socket?: ServerSocket<unknown, unknown>,
) => unknown;

export interface Endpoint<
  S extends InputSpec = InputSpec,
  O = unknown,
  Err extends DeclaredResponses = DeclaredResponses,
  H extends ResponseHeadersDeclaration = ResponseHeadersDeclaration,
  Idem extends boolean = boolean,
> {
  readonly [endpointBrand]: true;
  readonly __types?: { input: S; output: O; errors: Err; responseHeaders: H; idempotency: Idem };
  readonly method: Method;
  readonly path: string;
  readonly segments: readonly Segment[];
  readonly input: RuntimeInputSpec;
  readonly output: Schema<unknown> | CsvOutput | RawOutput | SocketOutput | SseOutput;
  readonly status: number;
  readonly errors: DeclaredResponses;
  readonly rateLimits: readonly RuntimeRateLimit[] | undefined;
  readonly idempotency: RuntimeIdempotency | undefined;
  readonly responseHeaders: NormalizedResponseHeaders;
  readonly access: RuntimeAccess;
  readonly handler: EndpointHandler;
}

export type {
  NormalizedResponseHeader,
  NormalizedResponseHeaders,
} from "./declaration-checks-headers.ts";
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
  const H extends ResponseHeadersDeclaration = Record<never, never>,
>(
  options: SseEndpointOptions<S, E, R, Err, H>,
  handler: (
    input: InputOf<S>,
    ctx: Readonly<Ctx>,
    resolved: ResolvedValues<R>,
  ) =>
    | AsyncIterable<SseEventOf<E>>
    | WithResponse<AsyncIterable<SseEventOf<E>>, keyof NoInfer<H> & string>
    | Promise<
        | AsyncIterable<SseEventOf<E>>
        | WithResponse<AsyncIterable<SseEventOf<E>>, keyof NoInfer<H> & string>
      >,
): Endpoint<S, SseOutput<E, Err>, Record<never, never>, H>;
export function defineEndpoint<
  S extends InputSpec,
  Row,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
>(
  options: CsvEndpointOptions<S, Row, R, Err, H, Ctx>,
  handler: (
    input: InputOf<S>,
    ctx: Readonly<Ctx>,
    resolved: ResolvedValues<R>,
  ) =>
    | Iterable<Row>
    | AsyncIterable<Row>
    | WithResponse<Iterable<Row> | AsyncIterable<Row>, keyof NoInfer<H> & string>
    | Promise<
        | Iterable<Row>
        | AsyncIterable<Row>
        | WithResponse<Iterable<Row> | AsyncIterable<Row>, keyof NoInfer<H> & string>
      >,
): Endpoint<S, CsvOutput<Row>, Err, H>;
export function defineEndpoint<
  S extends InputSpec,
  Receive extends Schema<unknown>,
  Send extends Schema<unknown>,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const H extends ResponseHeadersDeclaration = Record<never, never>,
>(
  options: SocketEndpointOptions<S, Receive, Send, R, H>,
  handler: (
    input: InputOf<S>,
    ctx: Readonly<Ctx>,
    resolved: ResolvedValues<R>,
    socket: ServerSocket<Infer<Receive>, Infer<Send>>,
  ) => void | Promise<void> | WithResponse<undefined | Promise<void>, keyof NoInfer<H> & string>,
): Endpoint<S, SocketOutput<Receive, Send>, Record<never, never>, H>;
export function defineEndpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const Idem extends IdempotencyDeclaration<S, Ctx, R> | undefined = undefined,
>(
  options: EndpointOptions<S, O, R, Err, H, Ctx> & {
    rateLimits: readonly RateLimitDeclaration<S, Ctx>[];
    idempotency?: Idem;
  },
  handler: SchemaEndpointHandler<S, O, Ctx, R, H>,
): Endpoint<
  S,
  O,
  WithRateLimitErrors<WithIdempotencyErrors<Err, Idem>>,
  H,
  Idem extends { principal: unknown } ? true : false
>;
export function defineEndpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const Idem extends IdempotencyDeclaration<S, Ctx, R> | undefined = undefined,
>(
  options: EndpointOptions<S, O, R, Err, H, Ctx> & {
    rateLimits?: undefined;
    idempotency?: Idem;
  },
  handler: SchemaEndpointHandler<S, O, Ctx, R, H>,
): Endpoint<
  S,
  O,
  WithIdempotencyErrors<Err, Idem>,
  H,
  Idem extends { principal: unknown } ? true : false
>;
export function defineEndpoint(
  options: AnyEndpointOptions,
  handler: (...args: never[]) => unknown,
): Endpoint {
  const callHandler = handler as Endpoint["handler"];
  assertDeclaration(options);
  const context = endpointContext(options.method, options.path);
  assertInputDeclarations(options, context);
  const {
      declaredIdempotency,
      declaredRateLimits,
      declaredStatus,
      declaredErrors,
      declaredResponseHeaders,
    } = assertOutputAndResponses(options, context),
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
  const rateLimits =
    declaredRateLimits === undefined
      ? undefined
      : Object.freeze(
          declaredRateLimits.map((rateLimit) => {
            if (rateLimit.keyKind !== "session") {
              return rateLimit;
            }
            const sessionIndex =
              access.kind === "required"
                ? access.requires.findIndex((req) => req.kamskiKind === "session")
                : -1;
            if (sessionIndex === -1) {
              throw new Error(
                `${context} declares rateLimits[${rateLimit.index}] key "session" without a session requirement in auth.requires`,
              );
            }
            return Object.freeze({ ...rateLimit, sessionIndex });
          }),
        );
  return Object.freeze({
    [endpointBrand]: true as const,
    access,
    handler: callHandler,
    input: Object.freeze({ ...options.input }),
    errors: Object.freeze({ ...declaredErrors }),
    idempotency: declaredIdempotency,
    rateLimits,
    responseHeaders: normalizedResponseHeaders(declaredResponseHeaders),
    method: options.method,
    output: options.output,
    path: options.path,
    status: declaredStatus ?? 200,
    segments: Object.freeze([...segments]),
  });
}
