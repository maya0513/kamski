import type {
  BodyFieldShape,
  CsvOutput,
  NoContentOutput,
  SocketOutput,
  SseErrorData,
  SseOutput,
} from "@kamski-js/core";
import type { Infer, Schema, ValidationMessageParams } from "@kamski-js/validation";
import type { DeclaredApiError } from "./api-error.ts";

type SchemaOutputOf<X> = X extends { readonly kamskiMultipart: true; readonly schema?: infer S }
  ? SchemaOutputOf<S>
  : X extends { readonly _output?: infer T }
    ? T
    : unknown;

type SchemaInputOf<X> = X extends { readonly kamskiMultipart: true; readonly schema?: infer S }
  ? SchemaInputOf<S>
  : X extends { readonly _input?: infer I }
    ? unknown extends I
      ? SchemaOutputOf<X>
      : I
    : SchemaOutputOf<X>;

type AllOptional<T> =
  T extends Record<string, unknown> ? (Partial<T> extends T ? true : false) : false;

type RequiredInputPart<S> = {
  [
    K in keyof S as unknown extends SchemaInputOf<S[K]>
      ? never
      : AllOptional<SchemaInputOf<S[K]>> extends true
        ? never
        : K
  ]: SchemaInputOf<S[K]>;
};

type OptionalInputPart<S> = {
  [
    K in keyof S as unknown extends SchemaInputOf<S[K]>
      ? never
      : AllOptional<SchemaInputOf<S[K]>> extends true
        ? K
        : never
  ]?: SchemaInputOf<S[K]>;
};

type Flatten<T> = { [K in keyof T]: T[K] };

type IdempotencyKeyInput<E> = E extends { readonly __types?: { idempotency: infer I } }
  ? I extends true
    ? { idempotencyKey?: string }
    : Record<never, never>
  : Record<never, never>;

export type ApiCallInput<E> = E extends { readonly __types?: { input: infer S } }
  ? Flatten<RequiredInputPart<S> & OptionalInputPart<S> & IdempotencyKeyInput<E>>
  : Record<string, never>;

export type ApiCallOutput<E> = E extends { readonly __types?: { output: infer O } }
  ? O extends SseOutput | SocketOutput
    ? never
    : O extends NoContentOutput
      ? undefined
      : O extends CsvOutput
        ? string
        : O
  : unknown;

type MethodOf<E> = E extends { readonly __types?: { method: infer M } } ? M : never;

type HeaderValueOf<D> = D extends { readonly required: true } ? string : string | undefined;

type DeclaredHeadersOf<H> = [H] extends [never]
  ? Record<never, never>
  : NonNullable<H> extends Record<string, unknown>
    ? {
        [K in keyof NonNullable<H> & string as Lowercase<K>]: HeaderValueOf<NonNullable<H>[K]>;
      }
    : Record<never, never>;

type ResponseHeadersOf<E> = E extends { readonly __types?: { responseHeaders: infer H } }
  ? DeclaredHeadersOf<H>
  : Record<never, never>;

type IdempotencyOf<E> = E extends { readonly __types?: { idempotency: infer I } } ? I : never;

type IdempotencyReplayHeaderOf<E> =
  true extends IdempotencyOf<E>
    ? IdempotencyOf<E> extends true
      ? { "idempotency-replayed"?: "true" }
      : Record<never, never>
    : Record<never, never>;

export type ApiCallHeaders<E> = Flatten<ResponseHeadersOf<E> & IdempotencyReplayHeaderOf<E>>;

export interface ApiCallResult<E> {
  body: ApiCallOutput<E>;
  headers: ApiCallHeaders<E>;
}

type SocketMessagesOf<E> = E extends { readonly __types?: { output: infer O } }
  ? O extends SocketOutput<infer Receive, infer Send>
    ? { receive: Receive; send: Send }
    : never
  : never;

export type ApiSocketSend<E> =
  SocketMessagesOf<E> extends { receive: infer Receive } ? SchemaInputOf<Receive> : never;

export type ApiSocketReceive<E> =
  SocketMessagesOf<E> extends { send: infer Send } ? SchemaOutputOf<Send> : never;

export type SocketKeyOf<Map> = {
  [K in keyof Map]: ApiSocketSend<Map[K]> extends never ? never : K;
}[keyof Map] &
  string;

type DeclaredErrorBodyOf<X> = X extends { readonly schema: infer S }
  ? DeclaredErrorBodyOf<S>
  : X extends { readonly contentTypes: readonly string[] }
    ? string
    : X extends { readonly _output?: infer T }
      ? T
      : unknown;

type ErrorsOf<E> = E extends { readonly __types?: { errors: infer Err } } ? Err : never;

type DeclaredErrorHeadersOf<X> = X extends { readonly headers?: infer H }
  ? DeclaredHeadersOf<H>
  : Record<never, never>;

export type ApiCallErrors<E> =
  ErrorsOf<E> extends Record<number, unknown>
    ? {
        [Status in keyof ErrorsOf<E> & number]: DeclaredApiError<
          Status,
          "HEAD" extends MethodOf<E>
            ? MethodOf<E> extends "HEAD"
              ? null
              : DeclaredErrorBodyOf<ErrorsOf<E>[Status]>
            : DeclaredErrorBodyOf<ErrorsOf<E>[Status]>,
          Flatten<DeclaredErrorHeadersOf<ErrorsOf<E>[Status]> & IdempotencyReplayHeaderOf<E>>
        >;
      }[keyof ErrorsOf<E> & number]
    : never;

type SseEventMapOf<E> = E extends { readonly __types?: { output: infer O } }
  ? O extends SseOutput<infer Ev, infer _Err>
    ? Ev
    : never
  : never;

type SseErrorSchemaOf<E> = E extends { readonly __types?: { output: infer O } }
  ? O extends { readonly error: infer Err }
    ? Err
    : never
  : never;

export type ApiCallStreamError<E> =
  SseErrorSchemaOf<E> extends Schema<infer T> ? (unknown extends T ? SseErrorData : T) : never;

export type ApiCallEvents<E> =
  SseEventMapOf<E> extends Record<string, Schema<unknown>>
    ? { [K in keyof SseEventMapOf<E>]: Infer<SseEventMapOf<E>[K]> }
    : never;

export type SseHandlersOf<E> = {
  [K in keyof ApiCallEvents<E> | "onError" | "onStreamError"]?: K extends "onError"
    ? (error: unknown) => void
    : K extends "onStreamError"
      ? (data: ApiCallStreamError<E>) => void
      : (data: ApiCallEvents<E>[K & keyof ApiCallEvents<E>]) => void;
};

export type SseKeyOf<Map> = {
  [K in keyof Map]: ApiCallEvents<Map[K]> extends never ? never : K;
}[keyof Map] &
  string;

export interface SseSubscription {
  close(): void;
}

export type SseListener = (event: MessageEvent<string>) => void;

export interface ApiEventSource {
  addEventListener(type: string, listener: SseListener): void;
  removeEventListener(type: string, listener: SseListener): void;
  close(): void;
}

export interface ApiEventSourceInit {
  withCredentials: boolean;
}

export type ApiEventSourceFactory = (url: string, init?: ApiEventSourceInit) => ApiEventSource;

export type ApiBodyField = BodyFieldShape;

export interface ApiDeclaredHeader {
  name: string;
  required: boolean;
}

export interface ApiRouteData {
  key: string;
  method: string;
  path: string;
  multipart?: boolean;
  idempotency?: boolean;
  webhook?: boolean;
  cors?: { credentials: boolean };
  socket?: boolean;
  sse?: boolean;
  noContent?: boolean;
  bodyFields?: Record<string, ApiBodyField>;
  formUnavailable?: boolean;
  errorStatuses?: readonly number[];
  rawErrorStatuses?: readonly number[];
  responseHeaders?: readonly ApiDeclaredHeader[];
  errorHeaders?: Readonly<Record<string, readonly ApiDeclaredHeader[]>>;
}

export interface ApiRequestInput {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  body?: unknown;
  idempotencyKey?: unknown;
}

export type ApiFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ValidationMessages {
  defaultLocale: string;
  messages: Record<string, Record<string, string>>;
  format?(locale: string, template: string, params: ValidationMessageParams): string;
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: ApiFetch;
  headers?: Record<string, string>;
  csrfCookieName?: string;
  eventSource?: ApiEventSourceFactory;
  webSocket?: (url: string) => {
    send(text: string): void;
    close(): void;
    addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  };
  locale?: string;
  validationMessages?: ValidationMessages;
}
