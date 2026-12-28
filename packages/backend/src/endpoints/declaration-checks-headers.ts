import { isHttpToken } from "@kamski-js/core/internal";
import type { Schema } from "@kamski-js/validation";
import type { NormalizedResponseHeaders, ResponseHeadersDeclaration } from "./endpoint-options.ts";
import { isRecordValue } from "./declaration-checks-schema.ts";

export const FRAMEWORK_RESPONSE_HEADERS = new Set([
  "access-control-allow-credentials",
  "access-control-allow-headers",
  "access-control-allow-methods",
  "access-control-allow-origin",
  "access-control-expose-headers",
  "access-control-max-age",
  "connection",
  "content-encoding",
  "content-length",
  "content-type",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "sec-websocket-accept",
  "sec-websocket-extensions",
  "sec-websocket-key",
  "sec-websocket-protocol",
  "sec-websocket-version",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "vary",
  "x-content-type-options",
  "x-kamski-declared-error",
  "x-request-id",
]);

export const CORS_SAFELISTED_RESPONSE_HEADERS = new Set([
  "cache-control",
  "content-language",
  "content-length",
  "content-type",
  "expires",
  "last-modified",
  "pragma",
]);

export function headerFieldNames(schema: Schema<unknown> | undefined): string[] {
  if (schema?.description?.kind !== "object") {
    return [];
  }
  return Object.keys(schema.description.shape);
}

export function normalizedResponseHeaders(
  declaration: ResponseHeadersDeclaration | undefined,
): NormalizedResponseHeaders {
  const normalized: NormalizedResponseHeaders = {};
  for (const [name, value] of Object.entries(declaration ?? {})) {
    const lower = name.toLowerCase();
    if (typeof value === "string") {
      normalized[lower] = { description: value, required: false };
    } else {
      normalized[lower] = {
        ...(value.description === undefined ? {} : { description: value.description }),
        required: value.required ?? false,
      };
    }
  }
  return normalized;
}

export function assertResponseHeadersDeclaration(
  declaration: unknown,
  subject: string,
  context: string,
): NormalizedResponseHeaders {
  if (declaration === undefined) {
    return {};
  }
  if (!isRecordValue(declaration)) {
    throw new TypeError(
      `${context} declares ${subject} that is not an object naming its response headers`,
    );
  }
  const seen = new Set<string>();
  for (const [name, value] of Object.entries(declaration)) {
    if (!isHttpToken(name)) {
      throw new Error(`${context} declares ${subject} with an invalid header name: ${name}`);
    }
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      throw new Error(
        `${context} declares ${subject} with the header "${lower}" more than once: header names are case-insensitive`,
      );
    }
    seen.add(lower);
    if (FRAMEWORK_RESPONSE_HEADERS.has(lower)) {
      throw new Error(
        `${context} declares ${subject} with the header "${lower}": the framework owns that header and the declaration covers the remaining response headers`,
      );
    }
    if (typeof value === "string") {
      if (value === "") {
        throw new Error(
          `${context} declares ${subject} header "${lower}" without a non-empty description`,
        );
      }
    } else if (isRecordValue(value)) {
      for (const key of Object.keys(value)) {
        if (key !== "description" && key !== "required") {
          throw new Error(
            `${context} declares ${subject} header "${lower}" with the unknown field "${key}": known fields are description, required`,
          );
        }
      }
      if (
        value.description !== undefined &&
        (typeof value.description !== "string" || value.description === "")
      ) {
        const message = `${context} declares ${subject} header "${lower}" without a non-empty description`;
        if (typeof value.description !== "string") {
          throw new TypeError(message);
        }
        throw new Error(message);
      }
      if (value.required !== undefined && typeof value.required !== "boolean") {
        throw new TypeError(
          `${context} declares ${subject} header "${lower}" with a required flag that is not a boolean`,
        );
      }
    } else {
      throw new TypeError(
        `${context} declares ${subject} header "${lower}" that is neither a description nor a header declaration object`,
      );
    }
  }
  return normalizedResponseHeaders(declaration as ResponseHeadersDeclaration);
}

export function assertSocketResponseHeadersDeclaration(
  declaration: unknown,
  context: string,
): NormalizedResponseHeaders {
  if (isRecordValue(declaration)) {
    for (const name of Object.keys(declaration)) {
      const lower = name.toLowerCase();
      if (
        ["connection", "sec-websocket-accept", "sec-websocket-protocol", "upgrade"].includes(lower)
      ) {
        throw new Error(
          `${context} declares responseHeaders with the header "${lower}": the framework owns that header on the upgrade response`,
        );
      }
    }
  }
  return assertResponseHeadersDeclaration(declaration, "responseHeaders", context);
}

export function assertHeadersDeclaration(schema: Schema<unknown>, context: string): void {
  const { description } = schema;
  if (description === undefined) {
    throw new Error(
      `${context} declares its headers schema without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`,
    );
  }
  if (description.kind !== "object") {
    throw new Error(`${context} must declare input.headers as an object schema naming its headers`);
  }
  const seen = new Set<string>();
  for (const name of Object.keys(description.shape)) {
    if (!isHttpToken(name)) {
      throw new Error(`${context} declares input.headers with the invalid header name "${name}"`);
    }
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      throw new Error(
        `${context} declares input.headers with the header "${lower}" more than once: header names are case-insensitive`,
      );
    }
    seen.add(lower);
  }
}

export function assertSseDeclaration(
  output: { error?: unknown; events: unknown },
  method: string,
  context: string,
): Record<string, Schema<unknown>> {
  if (method !== "GET") {
    throw new Error(`${context} declares sse events: sse endpoints must use GET`);
  }
  const { events } = output;
  if (!isRecordValue(events) || Object.keys(events).length === 0) {
    throw new Error(
      `${context} declares sse events with no events: declare at least one event schema`,
    );
  }
  for (const [name, schema] of Object.entries(events)) {
    if (name === "error") {
      throw new Error(
        `${context} declares sse event "error": the error event name is reserved for stream failures, so declare the error schema with sse(events, { error })`,
      );
    }
    if (
      typeof schema !== "object" ||
      schema === null ||
      typeof Reflect.get(schema, "run") !== "function"
    ) {
      throw new Error(`${context} declares sse event "${name}" that is not a schema`);
    }
    const described = schema as Schema<unknown>;
    if (described.description === undefined) {
      throw new Error(
        `${context} declares its sse event "${name}" schema without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`,
      );
    }
  }
  if (output.error !== undefined) {
    const errorSchema = output.error as Schema<unknown>;
    if (
      typeof errorSchema !== "object" ||
      errorSchema === null ||
      typeof Reflect.get(errorSchema, "run") !== "function"
    ) {
      throw new Error(`${context} declares sse error that is not a schema`);
    }
    if (errorSchema.description === undefined) {
      throw new Error(
        `${context} declares its sse error schema without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`,
      );
    }
  }
  return events as Record<string, Schema<unknown>>;
}
