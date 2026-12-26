import type { ResponseHeadersDeclaration } from "./requirements.ts";
import type { Schema } from "@kamski-js/validation";
import type { SseOutput, WithResponse } from "@kamski-js/core";
import { isHttpToken } from "@kamski-js/core/internal";
import {
  assertCoercePlacement,
  assertFilePlacement,
  describedSchema,
} from "./declaration-checks-schema.ts";

export function headerFieldNames(schema: Schema<unknown>): string[] {
  const { description } = schema;
  return description?.kind === "object" ? Object.keys(description.shape) : [];
}

export function assertHeadersDeclaration(schema: Schema<unknown>, context: string): void {
  const description = describedSchema("its headers schema", schema, context);
  if (description.kind !== "object") {
    throw new TypeError(
      `${context} must declare input.headers as an object schema naming its headers`,
    );
  }
  const seen = new Set<string>();
  for (const name of Object.keys(description.shape)) {
    if (!isHttpToken(name)) {
      throw new Error(`${context} declares input.headers with an invalid header name: ${name}`);
    }
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      throw new Error(
        `${context} declares input.headers with the header "${lower}" more than once: header names are case-insensitive`,
      );
    }
    seen.add(lower);
  }
  assertFilePlacement("headers", description, context);
}

export function assertSseDeclaration(output: SseOutput, method: string, context: string): void {
  if (method !== "GET") {
    throw new Error(
      `${context} declares sse events: sse endpoints must use GET, because clients subscribe with EventSource`,
    );
  }
  const entries = Object.entries(output.events);
  if (entries.length === 0) {
    throw new Error(`${context} declares sse with no events: declare at least one event schema`);
  }
  for (const [name, schema] of entries) {
    if (name === "error") {
      throw new Error(
        `${context} declares sse event "error": the error event is declared with the error option of sse(...)`,
      );
    }
    if (typeof (schema as { run?: unknown }).run !== "function") {
      throw new TypeError(`${context} declares sse event "${name}" that is not a schema`);
    }
    const description = describedSchema(`its sse event "${name}" schema`, schema, context);
    assertCoercePlacement("output", description, context);
    assertFilePlacement("events", description, context);
  }
  if (output.error !== undefined) {
    if (typeof (output.error as { run?: unknown }).run !== "function") {
      throw new TypeError(`${context} declares an sse error that is not a schema`);
    }
    const description = describedSchema("its sse error schema", output.error, context);
    assertCoercePlacement("output", description, context);
    assertFilePlacement("events", description, context);
  }
}

export interface NormalizedResponseHeader {
  description?: string;
  required: boolean;
}

export type NormalizedResponseHeaders = Readonly<Record<string, NormalizedResponseHeader>>;

const RESERVED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "access-control-allow-credentials",
  "access-control-allow-headers",
  "access-control-allow-methods",
  "access-control-allow-origin",
  "access-control-expose-headers",
  "access-control-max-age",
  "content-length",
  "content-type",
  "set-cookie",
  "vary",
  "x-content-type-options",
  "x-kamski-declared-error",
]);

export function assertResponseHeadersDeclaration(
  declaration: unknown,
  subject: string,
  context: string,
): void {
  if (declaration === undefined) {
    return;
  }
  if (typeof declaration !== "object" || declaration === null || Array.isArray(declaration)) {
    throw new TypeError(
      `${context} declares ${subject} that is not an object naming its response headers`,
    );
  }
  const seen = new Set<string>();
  for (const [name, declared] of Object.entries(declaration)) {
    if (!isHttpToken(name)) {
      throw new Error(`${context} declares ${subject} with an invalid header name: ${name}`);
    }
    const lower = name.toLowerCase();
    if (RESERVED_RESPONSE_HEADERS.has(lower)) {
      throw new Error(
        `${context} declares ${subject} with the header "${lower}": the framework owns that header and the declaration covers the remaining response headers`,
      );
    }
    if (seen.has(lower)) {
      throw new Error(
        `${context} declares ${subject} with the header "${lower}" more than once: header names are case-insensitive`,
      );
    }
    seen.add(lower);
    assertResponseHeaderValue({ context, declared, name: lower, subject });
  }
}

function assertResponseHeaderValue(args: {
  context: string;
  declared: unknown;
  name: string;
  subject: string;
}): void {
  const { context, declared, name, subject } = args;
  if (typeof declared === "string") {
    if (declared.length === 0) {
      throw new Error(
        `${context} declares ${subject} header "${name}" without a non-empty description`,
      );
    }
    return;
  }
  if (typeof declared !== "object" || declared === null || Array.isArray(declared)) {
    throw new TypeError(
      `${context} declares ${subject} header "${name}" that is neither a description nor a header declaration object`,
    );
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(declared));
  for (const key of Object.keys(record)) {
    if (key !== "description" && key !== "required") {
      throw new Error(
        `${context} declares ${subject} header "${name}" with the unknown field "${key}": a header declaration carries description and required`,
      );
    }
  }
  if (record.description !== undefined && typeof record.description !== "string") {
    throw new TypeError(
      `${context} declares ${subject} header "${name}" without a non-empty description`,
    );
  }
  if (typeof record.description === "string" && record.description.length === 0) {
    throw new Error(
      `${context} declares ${subject} header "${name}" without a non-empty description`,
    );
  }
  if (record.required !== undefined && typeof record.required !== "boolean") {
    throw new TypeError(
      `${context} declares ${subject} header "${name}" with a required flag that is not a boolean`,
    );
  }
}

export function normalizedResponseHeaders(
  declaration?: ResponseHeadersDeclaration,
): NormalizedResponseHeaders {
  const normalized: Record<string, NormalizedResponseHeader> = Object.create(null) as Record<
    string,
    NormalizedResponseHeader
  >;
  for (const [name, declared] of Object.entries(declaration ?? {})) {
    const lower = name.toLowerCase();
    normalized[lower] =
      typeof declared === "string"
        ? { description: declared, required: false }
        : {
            ...(declared.description === undefined ? {} : { description: declared.description }),
            required: declared.required ?? false,
          };
  }
  return Object.freeze(normalized);
}

export function responseHeadersProblem(
  declared: NormalizedResponseHeaders,
  present: Iterable<string>,
  exempt: readonly string[],
): string | null {
  const presentNames = new Set<string>();
  for (const name of present) {
    const lower = name.toLowerCase();
    if (!exempt.includes(lower)) {
      if (!Object.hasOwn(declared, lower)) {
        return lower;
      }
      presentNames.add(lower);
    }
  }
  for (const [name, header] of Object.entries(declared)) {
    if (header.required && !presentNames.has(name)) {
      return name;
    }
  }
  return null;
}

const SOCKET_OWNED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "sec-websocket-accept",
  "sec-websocket-protocol",
  "upgrade",
]);

export function assertSocketResponseHeadersDeclaration(
  declaration: ResponseHeadersDeclaration | undefined,
  context: string,
): void {
  for (const name of Object.keys(declaration ?? {})) {
    if (SOCKET_OWNED_RESPONSE_HEADERS.has(name.toLowerCase())) {
      throw new Error(
        `${context} declares responseHeaders with the header "${name.toLowerCase()}": the framework owns that header on the upgrade response and the declaration covers the remaining response headers`,
      );
    }
  }
}

export interface SuppliedResponseHeaders {
  headers: Record<string, string>;
  setCookies: readonly string[];
}

export function suppliedResponseHeaders(
  declared: NormalizedResponseHeaders,
  wrapped: WithResponse<unknown> | null,
): SuppliedResponseHeaders | null {
  const supplied = wrapped?.headers ?? {};
  if (responseHeadersProblem(declared, Object.keys(supplied), []) !== null) {
    return null;
  }
  const headers: Record<string, string> = {};
  try {
    const probe = new Headers();
    for (const [name, value] of Object.entries(supplied)) {
      probe.set(name, value);
      headers[name.toLowerCase()] = value;
    }
    for (const setCookie of wrapped?.setCookies ?? []) {
      probe.append("set-cookie", setCookie);
    }
  } catch {
    return null;
  }
  return { headers, setCookies: wrapped?.setCookies ?? [] };
}

export function applySuppliedResponseHeaders(
  headers: Headers,
  supplied: SuppliedResponseHeaders,
): void {
  for (const [name, headerValue] of Object.entries(supplied.headers)) {
    headers.set(name, headerValue);
  }
  for (const setCookie of supplied.setCookies) {
    headers.append("set-cookie", setCookie);
  }
}
