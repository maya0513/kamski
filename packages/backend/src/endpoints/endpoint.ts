import {
  isCsvOutput,
  isMultipartBody,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  isWithResponse,
  multipart,
  noContent,
  raw as coreRaw,
  socket as coreSocket,
  sse,
  withResponse,
  type CsvOutput,
  type MultipartBody,
  type NoContentOutput,
  type RawOutput,
  type Segment,
  type SocketMessages,
  type SocketOutput,
  type SseOutput,
  type WithResponse,
} from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import type {
  CacheInvalidationDeclaration,
  EndpointTransport,
  FormResponseDeclaration,
  IdempotencyDeclaration,
  InputSpec,
  Method,
  NormalizedCorsDeclaration,
  NormalizedDeclaredResponse,
  NormalizedResponseHeaders,
  OutputDeclaration,
  RateLimitDeclaration,
  Requirement,
  WebhookDeclaration,
} from "./endpoint-options.ts";

export {
  isCsvOutput,
  isMultipartBody,
  isNoContentOutput,
  isRawOutput,
  isSocketOutput,
  isSseOutput,
  isWithResponse,
  multipart,
  noContent,
  sse,
  withResponse,
};
export type {
  CsvOutput,
  MultipartBody,
  NoContentOutput,
  RawOutput,
  Segment,
  SocketMessages,
  SocketOutput,
  SseOutput,
  WithResponse,
};

export function raw(contentTypes: string | readonly string[]): RawOutput {
  const list = typeof contentTypes === "string" ? [contentTypes] : contentTypes;
  for (const contentType of list) {
    if (
      typeof contentType !== "string" ||
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+\/[!#$%&'*+.^_`|~0-9A-Za-z-]+(?:\s*;.*)?$/u.test(contentType) ||
      contentType !== contentType.trim()
    ) {
      throw new Error(`raw content type must be a media type: ${contentType}`);
    }
  }
  return coreRaw(contentTypes);
}

export function socket<Receive extends Schema<unknown>, Send extends Schema<unknown>>(
  messages: SocketMessages<Receive, Send>,
): SocketOutput<Receive, Send> {
  try {
    return coreSocket(messages);
  } catch {
    const candidate: unknown = messages;
    const record =
      typeof candidate === "object" && candidate !== null
        ? (candidate as Record<string, unknown>)
        : {};
    const output = {
      messages,
      receive: record.receive,
      send: record.send,
    };
    Object.defineProperty(output, Symbol.for("kamski.output"), { value: "socket" });
    return Object.freeze(output) as SocketOutput<Receive, Send>;
  }
}

export type EndpointAccess =
  | { kind: "public" }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | { kind: "required"; requires: readonly Requirement<any, any>[] };

export interface EndpointTypes {
  errors: Record<number, unknown>;
  idempotency: boolean;
  input: InputSpec;
  method: Method;
  output: unknown;
  responseHeaders: unknown;
}

export interface Endpoint<Ctx = unknown, Types extends EndpointTypes = EndpointTypes> {
  readonly __ctx?: Ctx | undefined;
  readonly __types: Types;
  readonly access: EndpointAccess;
  readonly cors?: NormalizedCorsDeclaration | undefined;
  readonly errors: Record<number, NormalizedDeclaredResponse>;
  readonly formResponse?: FormResponseDeclaration | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly handler: (...args: any[]) => any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly idempotency?: IdempotencyDeclaration<any, any, any> | undefined;
  readonly input: InputSpec;
  readonly invalidates: CacheInvalidationDeclaration;
  readonly method: Method;
  readonly output: OutputDeclaration;
  readonly path: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly rateLimits?: readonly RateLimitDeclaration<any, any>[] | undefined;
  readonly responseHeaders: NormalizedResponseHeaders;
  readonly segments: readonly Segment[];
  readonly status: number;
  readonly transport: readonly EndpointTransport[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly webhook?: WebhookDeclaration<any> | undefined;
}

const ENDPOINT_BRAND = Symbol.for("kamski.endpoint");

export function brandEndpoint<Value extends object>(value: Value): Value {
  Object.defineProperty(value, ENDPOINT_BRAND, { value: true });
  return value;
}

export function isEndpoint(value: unknown): value is Endpoint {
  return typeof value === "object" && value !== null && Reflect.get(value, ENDPOINT_BRAND) === true;
}

export function isSchema(value: unknown): value is Schema<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "run") === "function" &&
    typeof Reflect.get(value, "runAt") === "function"
  );
}

export { defineEndpoint } from "./define-endpoint.ts";
export { json } from "./json.ts";
export { defineRequirement } from "./requirements.ts";
