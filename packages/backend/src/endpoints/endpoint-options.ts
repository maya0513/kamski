import type {
  CsvOutput,
  NoContentOutput,
  RawOutput,
  SocketOutput,
  SseErrorData,
  SseOutput,
  WithResponse,
} from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import type { InputOf, InputSpec, Method } from "./endpoint.ts";
import type { IdempotencyDeclaration } from "./idempotency-declaration.ts";
import type { RateLimitDeclaration } from "./rate-limit.ts";
import type { CorsDeclaration } from "./cors-declaration.ts";
import type { WebhookDeclaration } from "./webhook-declaration.ts";
import type {
  DeclaredResponses,
  Requirement,
  ResolvedValues,
  ResponseHeadersDeclaration,
} from "./requirements.ts";

export type BodyOutputStatus = 200 | 201 | 202 | 203 | 206 | 207 | 208 | 226;

export interface EndpointOptions<
  S extends InputSpec,
  O,
  R extends readonly Requirement<unknown, never>[],
  Err extends DeclaredResponses = Record<never, never>,
  H extends ResponseHeadersDeclaration = Record<never, never>,
  Ctx = unknown,
  M extends Method = Method,
> {
  method: M;
  path: string;
  input?: S;
  output: Schema<O> | RawOutput;
  status?: BodyOutputStatus;
  errors?: Err;
  responseHeaders?: H;
  cors?: CorsDeclaration | undefined;
  rateLimits?: readonly RateLimitDeclaration<S, Ctx>[] | undefined;
  idempotency?: IdempotencyDeclaration<S, Ctx, R> | undefined;
  webhook?: WebhookDeclaration<Ctx> | undefined;
  auth: "public" | { requires: R };
}

export interface NoContentEndpointOptions<
  S extends InputSpec,
  R extends readonly Requirement<unknown, never>[],
  Err extends DeclaredResponses = Record<never, never>,
  H extends ResponseHeadersDeclaration = Record<never, never>,
  Ctx = unknown,
  M extends Method = Method,
> {
  method: M;
  path: string;
  input?: S;
  output: NoContentOutput;
  status?: M extends "HEAD" ? 200 : 204;
  errors?: Err;
  responseHeaders?: H;
  cors?: CorsDeclaration | undefined;
  rateLimits?: readonly RateLimitDeclaration<S, Ctx>[] | undefined;
  idempotency?: IdempotencyDeclaration<S, Ctx, R> | undefined;
  webhook?: WebhookDeclaration<Ctx> | undefined;
  auth: "public" | { requires: R };
}

export interface CsvEndpointOptions<
  S extends InputSpec,
  Row,
  R extends readonly Requirement<unknown, never>[],
  Err extends DeclaredResponses = Record<never, never>,
  H extends ResponseHeadersDeclaration = Record<never, never>,
  Ctx = unknown,
  M extends Method = Method,
> {
  method: M;
  path: string;
  input?: S;
  output: CsvOutput<Row>;
  status?: BodyOutputStatus;
  errors?: Err;
  responseHeaders?: H;
  cors?: CorsDeclaration | undefined;
  rateLimits?: readonly RateLimitDeclaration<S, Ctx>[] | undefined;
  idempotency?: never;
  webhook?: never;
  auth: "public" | { requires: R };
}

export interface SseEndpointOptions<
  S extends InputSpec,
  E extends Record<string, Schema<unknown>>,
  R extends readonly Requirement<unknown, never>[],
  Err extends Schema<SseErrorData> | undefined = undefined,
  H extends ResponseHeadersDeclaration = Record<never, never>,
  M extends Method = Method,
> {
  method: M;
  path: string;
  input?: S;
  output: SseOutput<E, Err>;
  status?: never;
  errors?: never;
  responseHeaders?: H;
  cors?: CorsDeclaration | undefined;
  rateLimits?: never;
  idempotency?: never;
  webhook?: never;
  auth: "public" | { requires: R };
}

export interface SocketEndpointOptions<
  S extends InputSpec,
  Receive extends Schema<unknown>,
  Send extends Schema<unknown>,
  R extends readonly Requirement<unknown, never>[],
  H extends ResponseHeadersDeclaration = Record<never, never>,
> {
  method: "GET";
  path: string;
  input?: S;
  output: SocketOutput<Receive, Send>;
  status?: never;
  errors?: never;
  responseHeaders?: H;
  cors?: never;
  rateLimits?: never;
  idempotency?: never;
  webhook?: never;
  auth: "public" | { requires: R };
}

export type AnyEndpointOptions<
  Err extends DeclaredResponses = Record<never, never>,
  H extends ResponseHeadersDeclaration = Record<never, never>,
> =
  | EndpointOptions<InputSpec, unknown, readonly Requirement<unknown, never>[], Err, H>
  | NoContentEndpointOptions<InputSpec, readonly Requirement<unknown, never>[], Err, H>
  | CsvEndpointOptions<InputSpec, unknown, readonly Requirement<unknown, never>[], Err, H>
  | SocketEndpointOptions<
      InputSpec,
      Schema<unknown>,
      Schema<unknown>,
      readonly Requirement<unknown, never>[],
      H
    >
  | SseEndpointOptions<
      InputSpec,
      Record<string, Schema<unknown>>,
      readonly Requirement<unknown, never>[],
      Schema<SseErrorData> | undefined,
      H
    >;

export type SchemaEndpointHandler<
  S extends InputSpec,
  O,
  Ctx,
  R extends readonly Requirement<unknown, never>[],
  H extends ResponseHeadersDeclaration,
> = (
  input: InputOf<S>,
  ctx: Readonly<Ctx>,
  resolved: ResolvedValues<R>,
) =>
  | Promise<O | Response | WithResponse<O, keyof NoInfer<H> & string>>
  | O
  | Response
  | WithResponse<O, keyof NoInfer<H> & string>;

export type NoContentEndpointHandler<
  S extends InputSpec,
  Ctx,
  R extends readonly Requirement<unknown, never>[],
  H extends ResponseHeadersDeclaration,
> = (
  input: InputOf<S>,
  ctx: Readonly<Ctx>,
  resolved: ResolvedValues<R>,
) =>
  | Promise<void | Response | WithResponse<undefined, keyof NoInfer<H> & string>>
  | void
  | Response
  | WithResponse<undefined, keyof NoInfer<H> & string>;
