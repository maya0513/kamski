import type {
  CsvOutput,
  NoContentOutput,
  SocketOutput,
  SseErrorData,
  SseEventOf,
  SseOutput,
  WithResponse,
} from "@kamski-js/core";
import type { Infer, Schema } from "@kamski-js/validation";
import type { ServerSocket } from "../socket.ts";
import { defineEndpointImpl } from "./endpoint-impl.ts";
import type { Endpoint, InputOf, InputSpec, Method } from "./endpoint.ts";
import type {
  AnyEndpointOptions,
  CsvEndpointOptions,
  EndpointOptions,
  NoContentEndpointHandler,
  NoContentEndpointOptions,
  SchemaEndpointHandler,
  SocketEndpointOptions,
  SseEndpointOptions,
} from "./endpoint-options.ts";
import type {
  IdempotencyDeclaration,
  WithIdempotencyErrors,
  WithRateLimitErrors,
} from "./idempotency-declaration.ts";
import type { RateLimitDeclaration } from "./rate-limit.ts";
import type {
  DeclaredResponses,
  Requirement,
  ResolvedValues,
  ResponseHeadersDeclaration,
} from "./requirements.ts";

export function defineEndpoint<
  S extends InputSpec,
  E extends Record<string, Schema<unknown>>,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends Schema<SseErrorData> | undefined,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: SseEndpointOptions<S, E, R, Err, H, M>,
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
): Endpoint<S, SseOutput<E, Err>, Record<never, never>, H, false, M>;
export function defineEndpoint<
  S extends InputSpec,
  Row,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: CsvEndpointOptions<S, Row, R, Err, H, Ctx, M>,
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
): Endpoint<S, CsvOutput<Row>, Err, H, false, M>;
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
): Endpoint<S, SocketOutput<Receive, Send>, Record<never, never>, H, false, "GET">;
export function defineEndpoint<
  S extends InputSpec,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: NoContentEndpointOptions<S, R, Err, H, Ctx, M> & {
    rateLimits: readonly RateLimitDeclaration<S, Ctx>[];
    idempotency: IdempotencyDeclaration<S, Ctx, R>;
  },
  handler: NoContentEndpointHandler<S, Ctx, R, H>,
): Endpoint<S, NoContentOutput, WithRateLimitErrors<WithIdempotencyErrors<Err, true>>, H, true, M>;
export function defineEndpoint<
  S extends InputSpec,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: NoContentEndpointOptions<S, R, Err, H, Ctx, M> & {
    rateLimits: readonly RateLimitDeclaration<S, Ctx>[];
    idempotency?: undefined;
  },
  handler: NoContentEndpointHandler<S, Ctx, R, H>,
): Endpoint<S, NoContentOutput, WithRateLimitErrors<Err>, H, false, M>;
export function defineEndpoint<
  S extends InputSpec,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: NoContentEndpointOptions<S, R, Err, H, Ctx, M> & {
    rateLimits?: undefined;
    idempotency: IdempotencyDeclaration<S, Ctx, R>;
  },
  handler: NoContentEndpointHandler<S, Ctx, R, H>,
): Endpoint<S, NoContentOutput, WithIdempotencyErrors<Err, true>, H, true, M>;
export function defineEndpoint<
  S extends InputSpec,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: NoContentEndpointOptions<S, R, Err, H, Ctx, M> & {
    rateLimits?: undefined;
    idempotency?: undefined;
  },
  handler: NoContentEndpointHandler<S, Ctx, R, H>,
): Endpoint<S, NoContentOutput, Err, H, false, M>;
export function defineEndpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: EndpointOptions<S, O, R, Err, H, Ctx, M> & {
    rateLimits: readonly RateLimitDeclaration<S, Ctx>[];
    idempotency: IdempotencyDeclaration<S, Ctx, R>;
  },
  handler: SchemaEndpointHandler<S, O, Ctx, R, H>,
): Endpoint<S, O, WithRateLimitErrors<WithIdempotencyErrors<Err, true>>, H, true, M>;
export function defineEndpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: EndpointOptions<S, O, R, Err, H, Ctx, M> & {
    rateLimits: readonly RateLimitDeclaration<S, Ctx>[];
    idempotency?: undefined;
  },
  handler: SchemaEndpointHandler<S, O, Ctx, R, H>,
): Endpoint<S, O, WithRateLimitErrors<Err>, H, false, M>;
export function defineEndpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: EndpointOptions<S, O, R, Err, H, Ctx, M> & {
    rateLimits?: undefined;
    idempotency: IdempotencyDeclaration<S, Ctx, R>;
  },
  handler: SchemaEndpointHandler<S, O, Ctx, R, H>,
): Endpoint<S, O, WithIdempotencyErrors<Err, true>, H, true, M>;
export function defineEndpoint<
  S extends InputSpec,
  O,
  Ctx,
  const R extends readonly Requirement<unknown, Ctx>[],
  const Err extends DeclaredResponses = Record<never, never>,
  const H extends ResponseHeadersDeclaration = Record<never, never>,
  const M extends Method = Method,
>(
  options: EndpointOptions<S, O, R, Err, H, Ctx, M> & {
    rateLimits?: undefined;
    idempotency?: undefined;
  },
  handler: SchemaEndpointHandler<S, O, Ctx, R, H>,
): Endpoint<S, O, Err, H, false, M>;
export function defineEndpoint(
  options: AnyEndpointOptions,
  handler: (...args: never[]) => unknown,
): Endpoint {
  return defineEndpointImpl(options, handler);
}
