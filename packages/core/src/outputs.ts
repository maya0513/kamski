import type { Infer, Schema } from "@kamski-js/validation";

export const DECLARED_ERROR_HEADER = "x-kamski-declared-error";

const BRAND = Symbol.for("kamski.output");

interface Brand<Kind extends string> {
  readonly [BRAND]: Kind;
}

function asBranded<Kind extends string, Value extends object>(
  value: Value,
  kind: Kind,
): Value & Brand<Kind>;
function asBranded(value: object): object {
  return value;
}

function branded<Kind extends string, Value extends object>(
  kind: Kind,
  value: Value,
): Value & Brand<Kind> {
  Object.defineProperty(value, BRAND, { value: kind });
  return asBranded(value, kind);
}

function asOutput<Value>(value: object, witness: { value?: Value }): Value;
function asOutput(value: object): object {
  return value;
}

function hasBrand(value: unknown, kind: string): boolean {
  return typeof value === "object" && value !== null && Reflect.get(value, BRAND) === kind;
}

export interface MultipartBody<BodySchema extends Schema<unknown> = Schema<unknown>> {
  readonly kamskiMultipart: true;
  readonly schema: BodySchema;
}

export function multipart<BodySchema extends Schema<unknown>>(
  schema: BodySchema,
): MultipartBody<BodySchema> {
  const candidate: unknown = schema;
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    typeof Reflect.get(candidate, "run") !== "function"
  ) {
    throw new TypeError("multipart body must declare a schema");
  }
  return Object.freeze({ kamskiMultipart: true as const, schema });
}

export function isMultipartBody(value: unknown): value is MultipartBody {
  return (
    typeof value === "object" && value !== null && Reflect.get(value, "kamskiMultipart") === true
  );
}

export type RawOutput = Brand<"raw"> & {
  readonly contentType: string;
  readonly contentTypes: readonly string[];
};

const MEDIA_TYPE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+\/[!#$%&'*+\-.^_`|~0-9A-Za-z]+(?:\s*;.*)?$/u;

export function raw(contentType: string | readonly string[]): RawOutput {
  const declared = typeof contentType === "string" ? [contentType] : contentType;
  if (!Array.isArray(declared)) {
    throw new TypeError('raw content type must be a media type such as "text/plain"');
  }
  if (declared.length === 0) {
    throw new Error("raw output must declare at least one content type");
  }
  const seen = new Set<string>();
  let firstDeclared = "";
  for (const entry of declared) {
    if (typeof entry !== "string" || !MEDIA_TYPE.test(entry.trim())) {
      throw new TypeError('raw content type must be a media type such as "text/plain"');
    }
    const semicolon = entry.indexOf(";");
    const essence = (semicolon === -1 ? entry : entry.slice(0, semicolon)).trim().toLowerCase();
    if (seen.size === 0) {
      firstDeclared = entry;
    }
    if (seen.has(essence)) {
      throw new Error(`raw output must not repeat the media type: ${essence}`);
    }
    seen.add(essence);
  }
  return Object.freeze(
    branded("raw", {
      contentType: firstDeclared,
      contentTypes: Object.freeze([...declared]),
    }),
  );
}

export function isRawOutput(value: unknown): value is RawOutput {
  return hasBrand(value, "raw");
}

export type NoContentOutput = Brand<"no-content"> & Schema<undefined>;

const NO_CONTENT: NoContentOutput = asOutput(Object.freeze(branded("no-content", {})), {});

export function noContent(): NoContentOutput {
  return NO_CONTENT;
}

export function isNoContentOutput(value: unknown): value is NoContentOutput {
  return hasBrand(value, "no-content");
}

export type SseEventOf<Events> = {
  [Name in keyof Events]: { data: Infer<Events[Name]>; event: Name; id?: string; retry?: number };
}[keyof Events];

export interface SseErrorData {
  code: string;
  message: string;
}

export interface SseOptions<
  ErrorSchema extends Schema<unknown> | undefined = Schema<SseErrorData>,
> {
  error?: ErrorSchema;
}

export type SseOutput<
  Events extends Record<string, Schema<unknown>> = Record<string, Schema<unknown>>,
  ErrorSchema extends Schema<unknown> | undefined = Schema<SseErrorData> | undefined,
> = Brand<"sse"> & {
  readonly contentType: "text/event-stream";
  readonly error: ErrorSchema;
  readonly events: Events;
};

export function sse<
  Events extends Record<string, Schema<unknown>>,
  ErrorSchema extends Schema<unknown> | undefined = Schema<SseErrorData>,
>(events: Events, options?: SseOptions<ErrorSchema>): SseOutput<Events, ErrorSchema> {
  const candidate: unknown = events;
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    throw new TypeError("sse output must declare its events");
  }
  return asOutput(
    Object.freeze(
      branded("sse", {
        contentType: "text/event-stream" as const,
        error: options?.error,
        events,
      }),
    ),
    {},
  );
}

export function isSseOutput(value: unknown): value is SseOutput {
  return hasBrand(value, "sse");
}

function hasRun(value: unknown): boolean {
  return (
    typeof value === "object" && value !== null && typeof Reflect.get(value, "run") === "function"
  );
}

export interface SocketMessages<
  Receive extends Schema<unknown> = Schema<unknown>,
  Send extends Schema<unknown> = Schema<unknown>,
> {
  receive: Receive;
  send: Send;
}

export type SocketOutput<
  Receive extends Schema<unknown> = Schema<unknown>,
  Send extends Schema<unknown> = Schema<unknown>,
> = Brand<"socket"> & {
  readonly messages: SocketMessages<Receive, Send>;
  readonly receive: Receive;
  readonly send: Send;
};

export function socket<Receive extends Schema<unknown>, Send extends Schema<unknown>>(
  messages: SocketMessages<Receive, Send>,
): SocketOutput<Receive, Send> {
  const candidate: unknown = messages;
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    !hasRun(Reflect.get(candidate, "receive")) ||
    !hasRun(Reflect.get(candidate, "send"))
  ) {
    throw new TypeError("socket output must declare receive and send message schemas");
  }
  return Object.freeze(
    branded("socket", { messages, receive: messages.receive, send: messages.send }),
  );
}

export function isSocketOutput(value: unknown): value is SocketOutput {
  return hasBrand(value, "socket");
}

export interface ResponseExtras<HeaderNames extends string = string> {
  headers?: Partial<Record<HeaderNames, string | undefined>>;
  setCookie?: string | readonly string[];
}

export type WithResponse<
  Value = unknown,
  HeaderNames extends string = never,
> = Brand<"with-response"> & {
  readonly __headerNames?: HeaderNames;
  readonly headers: Record<string, string>;
  readonly setCookies: readonly string[];
  readonly value: Value;
};

function setCookiesOf(setCookie: string | readonly string[] | undefined): string[] {
  if (setCookie === undefined) {
    return [];
  }
  return typeof setCookie === "string" ? [setCookie] : [...setCookie];
}

export function withResponse<Value>(
  value: Value,
  extras?: { setCookie?: string | readonly string[] },
): WithResponse<Value>;
export function withResponse<Value, Headers extends Record<string, string | undefined>>(
  value: Value,
  extras: { headers: Headers; setCookie?: string | readonly string[] },
): WithResponse<Value, keyof Headers & string>;
export function withResponse(
  value: unknown,
  extras?: {
    headers?: Record<string, string | undefined>;
    setCookie?: string | readonly string[];
  },
): WithResponse {
  const headers: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(extras?.headers ?? {})) {
    if (headerValue !== undefined) {
      headers[name] = headerValue;
    }
  }
  const setCookies = setCookiesOf(extras?.setCookie);
  return Object.freeze(branded("with-response", { headers, setCookies, value }));
}

export function isWithResponse(value: unknown): value is WithResponse {
  return hasBrand(value, "with-response");
}
