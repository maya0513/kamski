import type { Infer, Schema } from "../validation/schema.ts";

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

const rawOutputBrand: unique symbol = Symbol("kamski.backend.rawOutput");

export interface RawOutput {
  readonly [rawOutputBrand]: true;
  readonly contentType: string;
}

export function raw(contentType: string): RawOutput {
  if (
    !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+\/[!#$%&'*+\-.^_`|~0-9A-Za-z]+(?:\s*;.*)?$/u.test(contentType)
  ) {
    throw new TypeError(`raw content type is invalid: ${contentType}`);
  }
  return Object.freeze({ [rawOutputBrand]: true as const, contentType });
}

export function isRawOutput(value: unknown): value is RawOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { [rawOutputBrand]?: unknown })[rawOutputBrand] === true
  );
}

const sseOutputBrand: unique symbol = Symbol("kamski.backend.sseOutput");

export interface SseOutput<
  E extends Record<string, Schema<unknown>> = Record<string, Schema<unknown>>,
> {
  readonly [sseOutputBrand]: true;
  readonly contentType: "text/event-stream";
  readonly events: E;
}

export function sse<E extends Record<string, Schema<unknown>>>(events: E): SseOutput<E> {
  return Object.freeze({
    [sseOutputBrand]: true as const,
    contentType: "text/event-stream" as const,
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

const withResponseBrand: unique symbol = Symbol("kamski.backend.withResponse");

export interface ResponseExtras {
  headers?: Readonly<Record<string, string>>;
  setCookie?: string | readonly string[];
}

export interface WithResponse<O> {
  readonly [withResponseBrand]: true;
  readonly value: O;
  readonly headers: Readonly<Record<string, string>>;
  readonly setCookies: readonly string[];
}

export function withResponse<O>(value: O, extras: ResponseExtras = {}): WithResponse<O> {
  const setCookies: string[] = [];
  if (typeof extras.setCookie === "string") {
    setCookies.push(extras.setCookie);
  } else if (extras.setCookie !== undefined) {
    setCookies.push(...extras.setCookie);
  }
  return {
    [withResponseBrand]: true,
    headers: extras.headers ?? {},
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
