import type { Infer, Schema } from "@kamski-js/validation";

export interface MultipartBody<S extends Schema<unknown>> {
  readonly kamskiMultipart: true;
  readonly schema: S;
}

export function multipart<S extends Schema<unknown>>(schema: S): MultipartBody<S> {
  return Object.freeze({ kamskiMultipart: true as const, schema });
}

export function isMultipartBody(value: unknown): value is MultipartBody<Schema<unknown>> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kamskiMultipart?: unknown }).kamskiMultipart === true
  );
}

const rawOutputBrand: unique symbol = Symbol("kamski.core.rawOutput");

export interface RawOutput {
  readonly [rawOutputBrand]: true;
  readonly contentType: string;
  readonly contentTypes: readonly string[];
}

const RAW_CONTENT_TYPE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+\/[!#$%&'*+\-.^_`|~0-9A-Za-z]+(?:\s*;.*)?$/u;

export function raw(contentType: string | readonly string[]): RawOutput {
  const contentTypes = typeof contentType === "string" ? [contentType] : [...contentType];
  if (contentTypes.length === 0) {
    throw new Error("raw content types must declare at least one content type");
  }
  const essences = new Set<string>();
  let firstType = "";
  for (const declared of contentTypes) {
    if (typeof declared !== "string") {
      throw new TypeError(
        `raw content type must be a media type such as "text/html" or "image/png; charset=utf-8": received ${JSON.stringify(declared)}`,
      );
    }
    if (!RAW_CONTENT_TYPE.test(declared)) {
      throw new Error(
        `raw content type must be a media type such as "text/html" or "image/png; charset=utf-8": received ${JSON.stringify(declared)}`,
      );
    }
    if (firstType === "") {
      firstType = declared;
    }
    const semi = declared.indexOf(";"),
      essence = (semi === -1 ? declared : declared.slice(0, semi)).trim().toLowerCase();
    if (essences.has(essence)) {
      throw new Error(`raw content types repeat the media type: ${essence}`);
    }
    essences.add(essence);
  }
  return Object.freeze({
    [rawOutputBrand]: true as const,
    contentType: firstType,
    contentTypes: Object.freeze(contentTypes),
  });
}

export function isRawOutput(value: unknown): value is RawOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [rawOutputBrand]?: unknown })[rawOutputBrand] === true
  );
}

const sseOutputBrand: unique symbol = Symbol("kamski.core.sseOutput");

export interface SseErrorData {
  code: string;
  message: string;
}

export interface SseOptions<Err extends Schema<SseErrorData> = Schema<SseErrorData>> {
  error?: Err;
}

export interface SseOutput<
  E extends Record<string, Schema<unknown>> = Record<string, Schema<unknown>>,
  Err extends Schema<SseErrorData> | undefined = Schema<SseErrorData> | undefined,
> {
  readonly [sseOutputBrand]: true;
  readonly contentType: "text/event-stream";
  readonly events: E;
  readonly error: Err;
}

export function sse<E extends Record<string, Schema<unknown>>>(events: E): SseOutput<E, undefined>;
export function sse<
  E extends Record<string, Schema<unknown>>,
  const Err extends Schema<SseErrorData>,
>(events: E, options: SseOptions<Err>): SseOutput<E, Err>;
export function sse(events: Record<string, Schema<unknown>>, options?: SseOptions): SseOutput {
  return Object.freeze({
    [sseOutputBrand]: true as const,
    contentType: "text/event-stream" as const,
    error: options?.error,
    events: Object.freeze({ ...events }),
  });
}

export function isSseOutput(value: unknown): value is SseOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [sseOutputBrand]?: unknown })[sseOutputBrand] === true
  );
}

export type SseEventOf<E extends Record<string, Schema<unknown>>> = {
  [K in keyof E & string]: {
    data: Infer<E[K]>;
    event: K;
    id?: string;
    retry?: number;
  };
}[keyof E & string];

const withResponseBrand: unique symbol = Symbol("kamski.core.withResponse");

export const DECLARED_ERROR_HEADER = "x-kamski-declared-error";

export interface ResponseExtras<H extends string = string> {
  headers?: Partial<Record<H, string | undefined>>;
  setCookie?: string | readonly string[];
}

export interface WithResponse<O, H extends string = string> {
  readonly [withResponseBrand]: true;
  readonly value: O;
  readonly headers: Readonly<Record<string, string>>;
  readonly setCookies: readonly string[];
  readonly __headerNames?: H;
}

export function withResponse<O, const H extends string>(
  value: O,
  extras: ResponseExtras<H> & { headers: Partial<Record<H, string | undefined>> },
): WithResponse<O, H>;
export function withResponse<O>(
  value: O,
  extras?: { headers?: never; setCookie?: string | readonly string[] },
): WithResponse<O, never>;
export function withResponse<O, const H extends string = never>(
  value: O,
  extras: ResponseExtras<H> = {},
): WithResponse<O, H> {
  const setCookies: string[] = [];
  if (typeof extras.setCookie === "string") {
    setCookies.push(extras.setCookie);
  } else if (extras.setCookie !== undefined) {
    setCookies.push(...extras.setCookie);
  }
  const headers: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries<string | undefined>(extras.headers ?? {})) {
    if (headerValue !== undefined) {
      headers[name] = headerValue;
    }
  }
  return {
    [withResponseBrand]: true,
    headers,
    setCookies,
    value,
  };
}

export function isWithResponse(value: unknown): value is WithResponse<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [withResponseBrand]?: unknown })[withResponseBrand] === true
  );
}

const socketOutputBrand: unique symbol = Symbol("kamski.core.socketOutput");

export interface SocketMessages<
  Receive extends Schema<unknown> = Schema<unknown>,
  Send extends Schema<unknown> = Schema<unknown>,
> {
  receive: Receive;
  send: Send;
}

export interface SocketOutput<
  Receive extends Schema<unknown> = Schema<unknown>,
  Send extends Schema<unknown> = Schema<unknown>,
> {
  readonly [socketOutputBrand]: true;
  readonly messages: SocketMessages<Receive, Send>;
}

export function socket<Receive extends Schema<unknown>, Send extends Schema<unknown>>(
  messages: SocketMessages<Receive, Send>,
): SocketOutput<Receive, Send> {
  return Object.freeze({
    [socketOutputBrand]: true as const,
    messages: Object.freeze({ ...messages }),
  });
}

export function isSocketOutput(value: unknown): value is SocketOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [socketOutputBrand]?: unknown })[socketOutputBrand] === true
  );
}

export interface SocketTransport {
  send(text: string): void;
  close(code?: number, reason?: string): void;
  onMessage(listener: (text: string) => void): void;
  onClose(listener: () => void): void;
}

export interface SocketUpgradeHeaders {
  headers: Readonly<Record<string, string>>;
  setCookies: readonly string[];
}

export type SocketUpgradeResult =
  | ({ accepted: true } & SocketUpgradeHeaders)
  | { response: Response }
  | null;

const noContentOutputBrand: unique symbol = Symbol("kamski.core.noContentOutput");

export interface NoContentOutput {
  readonly [noContentOutputBrand]: true;
}

const NO_CONTENT_OUTPUT: NoContentOutput = Object.freeze({
  [noContentOutputBrand]: true as const,
});

export function noContent(): NoContentOutput {
  return NO_CONTENT_OUTPUT;
}

export function isNoContentOutput(value: unknown): value is NoContentOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [noContentOutputBrand]?: unknown })[noContentOutputBrand] === true
  );
}
