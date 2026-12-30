import type {
  CsvOutput,
  EndpointIdempotencyStore,
  MultipartBody,
  NoContentOutput,
  RawOutput,
  SocketOutput,
  SseEventOf,
  SseOutput,
  WithResponse,
} from "@kamski-js/core";
import type { RateLimitStore } from "@kamski-js/stores";
import type { CacheInvalidationDeclaration } from "./cache-invalidation.ts";

export type {
  CacheInvalidationArgs,
  CacheInvalidationDeclaration,
  EmptyInvalidatesDeclaration,
  InvalidatesDeclaration,
  StateChangingMethod,
} from "./cache-invalidation.ts";
import type { Infer, InputOf, Schema } from "@kamski-js/validation";

export type Method = "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";
export type EmptyDeclaration = Record<never, never>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnySchema = Schema<any, any>;

export interface InputSpec {
  body?: MultipartBody<AnySchema> | AnySchema;
  headers?: AnySchema;
  params?: AnySchema;
  query?: AnySchema;
}

export type RequirementResult<Value> =
  | { ok: false; response: Response }
  | { ok: true; value: Value };

export interface RequirementOpenApi {
  description?: string | undefined;
  headerParameter?:
    | { description?: string | undefined; name: string; required?: boolean | undefined }
    | undefined;
  responses?: Record<number, DeclaredResponseSpec> | undefined;
  securityScheme?: { name: string; scheme: Record<string, unknown> } | undefined;
}

export interface Requirement<Value = unknown, Ctx = unknown> {
  readonly dependsOn: readonly Requirement<unknown, never>[];
  readonly kamskiCookieName?: string | undefined;
  readonly kamskiCsrfCookieName?: string | undefined;
  readonly kamskiHeaderName?: string | undefined;
  readonly kamskiKind?: string | undefined;
  readonly name: string;
  readonly openapi?: RequirementOpenApi | undefined;
  resolve(
    request: Request,
    ctx: Ctx,
    deps: readonly unknown[],
  ): Promise<RequirementResult<Value>> | RequirementResult<Value>;
}

export type RequirementValues<Requires> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [Index in keyof Requires]: Requires[Index] extends Requirement<infer Value, any> ? Value : never;
};

export interface ResponseHeaderDeclaration {
  description?: string | undefined;
  required?: boolean | undefined;
}

export type ResponseHeadersDeclaration = Record<string, ResponseHeaderDeclaration | string>;

export type NormalizedResponseHeaders = Record<
  string,
  { description?: string | undefined; required: boolean }
>;

export type DeclaredResponseSpec =
  | RawOutput
  | AnySchema
  | {
      description?: string | undefined;
      headers?: ResponseHeadersDeclaration | undefined;
      schema: RawOutput | AnySchema;
    };

export type ErrorsDeclaration = Record<number, DeclaredResponseSpec>;

export interface NormalizedDeclaredResponse {
  description?: string | undefined;
  headers?: NormalizedResponseHeaders | undefined;
  schema: RawOutput | AnySchema;
}

export type RateLimitKey<Spec extends InputSpec = InputSpec, Ctx = unknown> =
  | "ip"
  | "session"
  | ((
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      input: ResolvedInput<Spec> & Record<string, any>,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ctx: Readonly<Ctx> & Record<string, any>,
      info: RateLimitKeyInfo,
    ) => string);

export interface RateLimitKeyInfo {
  clientIp: string | undefined;
  principal: string | undefined;
  sessionId: string | undefined;
}

export interface RateLimitDeclaration<Spec extends InputSpec = InputSpec, Ctx = unknown> {
  count?: "failures" | "requests" | undefined;
  key: RateLimitKey<Spec, Ctx>;
  limit: number;
  onMissingIp?: "reject" | "shared" | undefined;
  resetOnSuccess?: boolean | undefined;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

export interface IdempotencyDeclaration<
  Spec extends InputSpec = InputSpec,
  Ctx = unknown,
  Requires = readonly [],
> {
  maxStoredResponseBytes: number;
  principal: (
    input: ResolvedInput<Spec>,
    ctx: Readonly<Ctx>,
    resolved: RequirementValues<Requires>,
  ) => string;
  retainCompletedMs: number;
  retainPendingMs: number;
  store: EndpointIdempotencyStore | ((ctx: Readonly<Ctx>) => EndpointIdempotencyStore);
}

export interface WebhookVerifyArgs<Ctx = unknown> {
  ctx: Readonly<Ctx>;
  headers: Headers;
  rawBody: Uint8Array<ArrayBuffer>;
  signature: string;
}

export interface WebhookDeclaration<Ctx = unknown> {
  contentType: string;
  signatureHeader: string;
  verify: (args: WebhookVerifyArgs<Ctx>) => boolean | Promise<boolean>;
}

export type EndpointTransport = "fetch" | "form";

export type FormResponseDeclaration = { page: string } | { redirect: string };

export interface CorsDeclaration {
  credentials?: boolean | undefined;
  exposeHeaders?: readonly string[] | undefined;
  maxAge?: number | undefined;
  origins: readonly string[];
}

export interface NormalizedCorsDeclaration {
  credentials: boolean;
  exposeHeaders: string[];
  maxAge?: number | undefined;
  origins: string[];
}

export type OutputDeclaration =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | CsvOutput<any>
  | NoContentOutput
  | RawOutput
  | AnySchema
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | SocketOutput<any, any>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | SseOutput<any, any>;

type SchemaOutputOf<Declared> =
  Declared extends MultipartBody<infer BodySchema>
    ? Infer<BodySchema>
    : Declared extends AnySchema
      ? Infer<Declared>
      : undefined;

export type BodyOf<Spec> = "body" extends keyof Spec ? SchemaOutputOf<Spec["body"]> : undefined;

export type PositionOf<Spec, Key extends "headers" | "params" | "query"> = Key extends keyof Spec
  ? SchemaOutputOf<Spec[Key]>
  : EmptyDeclaration;

export interface ResolvedInput<Spec extends InputSpec = InputSpec> {
  body: BodyOf<Spec>;
  headers: PositionOf<Spec, "headers">;
  params: PositionOf<Spec, "params">;
  query: PositionOf<Spec, "query">;
}

type SchemaInputOf<Declared> =
  Declared extends MultipartBody<infer BodySchema>
    ? InputOf<BodySchema>
    : Declared extends AnySchema
      ? InputOf<Declared>
      : never;

type CallValueOf<Spec, Key extends "body" | "headers" | "params" | "query"> = Key extends keyof Spec
  ? SchemaInputOf<Spec[Key]>
  : never;

type DeclaredCallValue<Spec, Key extends "body" | "headers" | "params" | "query"> =
  unknown extends CallValueOf<Spec, Key> ? never : CallValueOf<Spec, Key>;

type RequiredCallInput<Spec> = {
  [
    Key in "body" | "headers" | "params" | "query" as [DeclaredCallValue<Spec, Key>] extends [never]
      ? never
      : Record<never, never> extends DeclaredCallValue<Spec, Key>
        ? never
        : Key
  ]: DeclaredCallValue<Spec, Key>;
};

type OptionalCallInput<Spec> = {
  [
    Key in "body" | "headers" | "params" | "query" as [DeclaredCallValue<Spec, Key>] extends [never]
      ? never
      : Record<never, never> extends DeclaredCallValue<Spec, Key>
        ? Key
        : never
  ]?: DeclaredCallValue<Spec, Key>;
};

type Flatten<Value> = { [Key in keyof Value]: Value[Key] };

export type EndpointCallInput<EndpointLike> =
  NonNullable<EndpointLike extends { readonly __types?: infer Types } ? Types : never> extends {
    input: infer Spec;
  }
    ? Flatten<RequiredCallInput<Spec> & OptionalCallInput<Spec>>
    : EmptyDeclaration;

export type SseErrorEvent<ErrorSchema> = ErrorSchema extends AnySchema
  ? { data: Infer<ErrorSchema>; event: "error"; id?: string; retry?: number }
  : never;

export type EndpointCallOutput<EndpointLike> =
  NonNullable<EndpointLike extends { readonly __types?: infer Types } ? Types : never> extends {
    output: infer Output;
  }
    ? Output extends NoContentOutput
      ? undefined
      : // eslint-disable-next-line @typescript-eslint/no-explicit-any
        Output extends CsvOutput<any>
        ? string
        : // eslint-disable-next-line @typescript-eslint/no-explicit-any
          Output extends SseOutput<any, any>
          ? never
          : // eslint-disable-next-line @typescript-eslint/no-explicit-any
            Output extends SocketOutput<any, any>
            ? never
            : Output extends RawOutput
              ? Response
              : Output extends AnySchema
                ? Infer<Output>
                : Output
    : unknown;

export interface SocketHandle<Receive = unknown, Send = unknown> {
  close(code?: number, reason?: string): void;
  onClose(listener: () => void): void;
  onMessage(handler: (message: Receive) => Promise<void> | void): void;
  send(message: Send): void;
}

export type HandlerResult<Value, HeaderNames extends string = never> =
  | Value
  | Response
  | WithResponse<Value, HeaderNames>;

export type EndpointHandler<
  Spec extends InputSpec = InputSpec,
  Value = unknown,
  Ctx = unknown,
  Requires = readonly [],
  HeaderNames extends string = never,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Socket = SocketHandle<any, any>,
> = (
  input: ResolvedInput<Spec>,
  ctx: Readonly<Ctx>,
  resolved: RequirementValues<Requires>,
  socket: Socket,
) => Promise<HandlerResult<Value, HeaderNames>> | HandlerResult<Value, HeaderNames>;

export type BodyStatus = 200 | 201 | 202 | 203 | 206 | 207 | 208 | 226;

export interface BaseEndpointOptions<
  Spec extends InputSpec = InputSpec,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Requires extends readonly Requirement<any, any>[] = readonly [],
  Errors = EmptyDeclaration,
  Headers = EmptyDeclaration,
  Ctx = unknown,
  MethodType extends Method = Method,
> {
  auth: "public" | { requires: Requires };
  cors?: CorsDeclaration | undefined;
  errors?: Errors | undefined;
  formResponse?: FormResponseDeclaration | undefined;
  idempotency?: IdempotencyDeclaration<Spec, Ctx, Requires> | undefined;
  input?: Spec | undefined;
  invalidates?: CacheInvalidationDeclaration<Spec> | undefined;
  method: MethodType;
  path: string;
  rateLimits?: readonly RateLimitDeclaration<Spec, Ctx>[] | undefined;
  responseHeaders?: Headers | undefined;
  transport?: readonly EndpointTransport[] | undefined;
  webhook?: WebhookDeclaration<Ctx> | undefined;
}

export interface EndpointOptions<
  Spec extends InputSpec = InputSpec,
  OutputValue = unknown,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Requires extends readonly Requirement<any, any>[] = readonly [],
  Errors = EmptyDeclaration,
  Headers = EmptyDeclaration,
  Ctx = unknown,
  MethodType extends Method = Method,
> extends BaseEndpointOptions<Spec, Requires, Errors, Headers, Ctx, MethodType> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  output: Schema<OutputValue, any> | RawOutput;
  status?: BodyStatus | undefined;
}

export interface NoContentEndpointOptions<
  Spec extends InputSpec = InputSpec,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Requires extends readonly Requirement<any, any>[] = readonly [],
  Errors = EmptyDeclaration,
  Headers = EmptyDeclaration,
  Ctx = unknown,
  MethodType extends Method = Method,
> extends BaseEndpointOptions<Spec, Requires, Errors, Headers, Ctx, MethodType> {
  output: NoContentOutput;
  status?: (MethodType extends "HEAD" ? 200 : 204) | undefined;
}

export interface CsvEndpointOptions<
  Spec extends InputSpec = InputSpec,
  Row = unknown,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Requires extends readonly Requirement<any, any>[] = readonly [],
  Errors = EmptyDeclaration,
  Headers = EmptyDeclaration,
  Ctx = unknown,
  MethodType extends Method = Method,
> extends BaseEndpointOptions<Spec, Requires, Errors, Headers, Ctx, MethodType> {
  output: CsvOutput<Row>;
  status?: BodyStatus | undefined;
}

export interface SseEndpointOptions<
  Spec extends InputSpec = InputSpec,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Events extends Record<string, AnySchema> = Record<string, AnySchema>,
  ErrorSchema extends AnySchema | undefined = undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Requires extends readonly Requirement<any, any>[] = readonly [],
  Errors = EmptyDeclaration,
  Headers = EmptyDeclaration,
  Ctx = unknown,
  MethodType extends Method = Method,
> extends BaseEndpointOptions<Spec, Requires, Errors, Headers, Ctx, MethodType> {
  output: SseOutput<Events, ErrorSchema>;
  status?: never;
}

export interface SocketEndpointOptions<
  Spec extends InputSpec = InputSpec,
  Receive extends AnySchema = AnySchema,
  Send extends AnySchema = AnySchema,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Requires extends readonly Requirement<any, any>[] = readonly [],
  Errors = EmptyDeclaration,
  Headers = EmptyDeclaration,
  Ctx = unknown,
  MethodType extends Method = Method,
> extends BaseEndpointOptions<Spec, Requires, Errors, Headers, Ctx, MethodType> {
  output: SocketOutput<Receive, Send>;
  status?: never;
}

export type { SseEventOf };
