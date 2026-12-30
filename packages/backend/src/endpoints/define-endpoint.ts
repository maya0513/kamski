import type {
  CsvOutput,
  NoContentOutput,
  RawOutput,
  SocketOutput,
  SseEventOf,
  SseOutput,
  WithResponse,
} from "@kamski-js/core";
import type { Infer, Schema } from "@kamski-js/validation";
import type { Endpoint, EndpointTypes } from "./endpoint.ts";
import type {
  AnySchema,
  CsvEndpointOptions,
  EmptyDeclaration,
  EndpointHandler,
  EmptyInvalidatesDeclaration,
  EndpointOptions,
  HandlerResult,
  InvalidatesDeclaration,
  IdempotencyDeclaration,
  InputSpec,
  Method,
  NoContentEndpointOptions,
  Requirement,
  ResolvedInput,
  RateLimitDeclaration,
  RequirementValues,
  SocketEndpointOptions,
  SocketHandle,
  SseEndpointOptions,
  SseErrorEvent,
} from "./endpoint-options.ts";
import { defineEndpointImpl } from "./endpoint-impl.ts";
import type { RawEndpointOptions } from "./endpoint-declaration.ts";

type ErrorBody<Declared> = Declared extends { schema: infer Inner }
  ? ErrorBody<Inner>
  : Declared extends { readonly _output?: infer Body }
    ? NonNullable<Body>
    : never;

interface FrameworkError<Body> {
  schema: Schema<Body>;
}

type MergeError<Declared, Body> = [Declared] extends [never]
  ? FrameworkError<Body>
  : { schema: Schema<ErrorBody<Declared> | Body> };

type DeclaredErrors<Options> = Options extends { errors: infer Errors } ? Errors : EmptyDeclaration;

export type EndpointErrors<Options> = {
  [Status in keyof DeclaredErrors<Options>]: DeclaredErrors<Options>[Status];
} & (Options extends { rateLimits: unknown }
  ? { 429: FrameworkError<{ error: "rate_limited" }> }
  : EmptyDeclaration) &
  (Options extends { idempotency: unknown }
    ? {
        400: MergeError<
          Options extends { errors: { 400: infer Declared } } ? Declared : never,
          { error: "idempotency_key_invalid" | "idempotency_key_required" }
        >;
        409: MergeError<
          Options extends { errors: { 409: infer Declared } } ? Declared : never,
          { error: "idempotency_in_progress" }
        >;
        422: MergeError<
          Options extends { errors: { 422: infer Declared } } ? Declared : never,
          { error: "idempotency_key_reused" }
        >;
      }
    : EmptyDeclaration);

export interface DeclaredEndpointTypes<
  Spec extends InputSpec,
  Output,
  Options,
  MethodType extends Method,
  Headers,
> extends EndpointTypes {
  errors: EndpointErrors<Options>;
  idempotency: Options extends { idempotency: unknown } ? true : boolean;
  input: Spec;
  method: MethodType;
  output: Output;
  responseHeaders: Headers;
}

export type DeclaredEndpoint<
  Spec extends InputSpec,
  Output,
  Ctx,
  Options,
  MethodType extends Method,
  Headers,
> = Endpoint<Ctx, DeclaredEndpointTypes<Spec, Output, Options, MethodType, Headers>>;

type HeaderNamesOf<Headers> = keyof Headers & string;

type OptionsShape<Errors, RateLimits, Idem> = { errors: Errors } & ([RateLimits] extends [
  readonly unknown[],
]
  ? { rateLimits: RateLimits }
  : EmptyDeclaration) &
  ([Idem] extends [object] ? { idempotency: Idem } : EmptyDeclaration);

export function defineEndpoint<
  Spec extends InputSpec,
  Receive extends AnySchema,
  Send extends AnySchema,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Requires extends readonly Requirement<any, any>[],
  const Errors,
  const Headers,
  const MethodType extends Method,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const RateLimits extends readonly RateLimitDeclaration<Spec, never>[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Idem extends IdempotencyDeclaration<Spec, never, Requires> | undefined,
>(
  options: Omit<
    SocketEndpointOptions<Spec, Receive, Send, Requires, Errors, Headers, Ctx, MethodType>,
    "idempotency" | "invalidates" | "rateLimits"
  > &
    EmptyInvalidatesDeclaration<MethodType> & {
      idempotency?: Idem;
      method: MethodType;
      rateLimits?: RateLimits;
    },
  handler: (
    input: ResolvedInput<Spec>,
    ctx: Readonly<Ctx>,
    resolved: RequirementValues<Requires>,
    socket: SocketHandle<Infer<Receive>, Infer<Send>>,
  ) =>
    | Promise<void | undefined>
    | undefined
    | void
    | WithResponse<Promise<void> | undefined, NoInfer<HeaderNamesOf<Headers>>>,
): DeclaredEndpoint<
  Spec,
  SocketOutput<Receive, Send>,
  Ctx,
  OptionsShape<Errors, RateLimits, Idem>,
  MethodType,
  Headers
>;
export function defineEndpoint<
  Spec extends InputSpec,
  Events extends Record<string, AnySchema>,
  ErrorSchema extends AnySchema | undefined,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Requires extends readonly Requirement<any, any>[],
  const Errors,
  const Headers,
  const MethodType extends Method,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const RateLimits extends readonly RateLimitDeclaration<Spec, never>[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Idem extends IdempotencyDeclaration<Spec, never, Requires> | undefined,
>(
  options: Omit<
    SseEndpointOptions<Spec, Events, ErrorSchema, Requires, Errors, Headers, Ctx, MethodType>,
    "idempotency" | "invalidates" | "output" | "rateLimits"
  > &
    EmptyInvalidatesDeclaration<MethodType> & {
      idempotency?: Idem;
      method: MethodType;
      output: SseOutput<Events, ErrorSchema>;
      rateLimits?: RateLimits;
    },
  handler: EndpointHandler<
    Spec,
    AsyncIterable<
      | SseErrorEvent<ErrorSchema>
      | SseEventOf<Events>
      | { data: unknown; event: string; id?: string; retry?: number }
    >,
    Ctx,
    Requires,
    NoInfer<HeaderNamesOf<Headers>>
  >,
): DeclaredEndpoint<
  Spec,
  SseOutput<Events, ErrorSchema>,
  Ctx,
  OptionsShape<Errors, RateLimits, Idem>,
  MethodType,
  Headers
>;
export function defineEndpoint<
  Spec extends InputSpec,
  Row,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Requires extends readonly Requirement<any, any>[],
  const Errors,
  const Headers,
  const MethodType extends Method,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const RateLimits extends readonly RateLimitDeclaration<Spec, never>[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Idem extends IdempotencyDeclaration<Spec, never, Requires> | undefined,
>(
  options: Omit<
    CsvEndpointOptions<Spec, Row, Requires, Errors, Headers, Ctx, MethodType>,
    "idempotency" | "invalidates" | "rateLimits"
  > &
    EmptyInvalidatesDeclaration<MethodType> & {
      idempotency?: Idem;
      method: MethodType;
      rateLimits?: RateLimits;
    },
  handler: EndpointHandler<
    Spec,
    AsyncIterable<Row> | Iterable<Row>,
    Ctx,
    Requires,
    NoInfer<HeaderNamesOf<Headers>>
  >,
): DeclaredEndpoint<
  Spec,
  CsvOutput<Row>,
  Ctx,
  OptionsShape<Errors, RateLimits, Idem>,
  MethodType,
  Headers
>;
export function defineEndpoint<
  Spec extends InputSpec,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Requires extends readonly Requirement<any, any>[],
  const Errors,
  const Headers,
  const MethodType extends Method,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const RateLimits extends readonly RateLimitDeclaration<Spec, never>[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Idem extends IdempotencyDeclaration<Spec, never, Requires> | undefined,
>(
  options: Omit<
    NoContentEndpointOptions<Spec, Requires, Errors, Headers, Ctx, MethodType>,
    "idempotency" | "invalidates" | "rateLimits"
  > &
    InvalidatesDeclaration<MethodType, Spec, undefined> & {
      idempotency?: Idem;
      method: MethodType;
      rateLimits?: RateLimits;
    },
  handler: EndpointHandler<Spec, undefined, Ctx, Requires, NoInfer<HeaderNamesOf<Headers>>>,
): DeclaredEndpoint<
  Spec,
  NoContentOutput,
  Ctx,
  OptionsShape<Errors, RateLimits, Idem>,
  MethodType,
  Headers
>;
export function defineEndpoint<
  Spec extends InputSpec,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Requires extends readonly Requirement<any, any>[],
  const Errors,
  const Headers,
  const MethodType extends Method,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const RateLimits extends readonly RateLimitDeclaration<Spec, never>[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Idem extends IdempotencyDeclaration<Spec, never, Requires> | undefined,
>(
  options: Omit<
    EndpointOptions<Spec, unknown, Requires, Errors, Headers, Ctx, MethodType>,
    "idempotency" | "invalidates" | "rateLimits"
  > &
    InvalidatesDeclaration<MethodType, Spec, Response> & {
      idempotency?: Idem;
      method: MethodType;
      output: RawOutput;
      rateLimits?: RateLimits;
    },
  handler: (
    input: ResolvedInput<Spec>,
    ctx: Readonly<Ctx>,
    resolved: RequirementValues<Requires>,
  ) =>
    | Promise<HandlerResult<Response, NoInfer<HeaderNamesOf<Headers>>>>
    | HandlerResult<Response, NoInfer<HeaderNamesOf<Headers>>>,
): DeclaredEndpoint<
  Spec,
  RawOutput,
  Ctx,
  OptionsShape<Errors, RateLimits, Idem>,
  MethodType,
  Headers
>;
export function defineEndpoint<
  Spec extends InputSpec,
  OutputValue,
  Ctx,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Requires extends readonly Requirement<any, any>[],
  const Errors,
  const Headers,
  const MethodType extends Method,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const RateLimits extends readonly RateLimitDeclaration<Spec, never>[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Idem extends IdempotencyDeclaration<Spec, never, Requires> | undefined,
>(
  options: Omit<
    EndpointOptions<Spec, OutputValue, Requires, Errors, Headers, Ctx, MethodType>,
    "idempotency" | "invalidates" | "rateLimits"
  > &
    InvalidatesDeclaration<MethodType, Spec, OutputValue> & {
      idempotency?: Idem;
      method: MethodType;
      rateLimits?: RateLimits;
    },
  handler: EndpointHandler<Spec, OutputValue, Ctx, Requires, NoInfer<HeaderNamesOf<Headers>>>,
): DeclaredEndpoint<
  Spec,
  OutputValue,
  Ctx,
  OptionsShape<Errors, RateLimits, Idem>,
  MethodType,
  Headers
>;
export function defineEndpoint(options: unknown, handler: unknown): Endpoint {
  return defineEndpointImpl(options as RawEndpointOptions, handler);
}
