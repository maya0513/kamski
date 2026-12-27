import type {
  CsvOutput,
  MultipartBody,
  NoContentOutput,
  RawOutput,
  Segment,
  SocketOutput,
  SseOutput,
} from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import type { ServerSocket } from "../socket.ts";

export type { ServerSocket, SocketTransport } from "../socket.ts";
import type { NormalizedResponseHeaders } from "./declaration-checks-headers.ts";
import { endpointBrand } from "./endpoint-impl.ts";

import type { DeclaredResponses, Requirement, ResponseHeadersDeclaration } from "./requirements.ts";
import type { RuntimeRateLimit } from "./rate-limit.ts";
import type { RuntimeCors } from "./cors-declaration.ts";
import type { RuntimeWebhook } from "./webhook-declaration.ts";

export type { CorsDeclaration } from "./cors-declaration.ts";

export type { WebhookDeclaration, WebhookVerifyArgs } from "./webhook-declaration.ts";
import type { RuntimeIdempotency } from "./idempotency-declaration.ts";

export type { IdempotencyDeclaration, IdempotencyErrors } from "./idempotency-declaration.ts";

export type {
  AnyEndpointOptions,
  BodyOutputStatus,
  CsvEndpointOptions,
  EndpointOptions,
  NoContentEndpointOptions,
  SocketEndpointOptions,
  SseEndpointOptions,
} from "./endpoint-options.ts";

export {
  csv,
  isCsvOutput,
  isMultipartBody,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  isWithResponse,
  multipart,
  noContent,
  raw,
  socket,
  sse,
  withResponse,
  type CsvColumn,
  type CsvOptions,
  type CsvOutput,
  type CsvValue,
  type MultipartBody,
  type NoContentOutput,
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
  M extends Method = Method,
> {
  readonly [endpointBrand]: true;
  readonly __types?: {
    input: S;
    output: O;
    errors: Err;
    responseHeaders: H;
    idempotency: Idem;
    method: M;
  };
  readonly method: M;
  readonly path: string;
  readonly segments: readonly Segment[];
  readonly input: RuntimeInputSpec;
  readonly output:
    | Schema<unknown>
    | CsvOutput
    | NoContentOutput
    | RawOutput
    | SocketOutput
    | SseOutput;
  readonly status: number;
  readonly errors: DeclaredResponses;
  readonly rateLimits: readonly RuntimeRateLimit[] | undefined;
  readonly idempotency: RuntimeIdempotency | undefined;
  readonly webhook: RuntimeWebhook | undefined;
  readonly cors: RuntimeCors | undefined;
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

export { defineEndpoint } from "./define-endpoint.ts";
