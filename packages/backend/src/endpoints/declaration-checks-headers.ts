import type { Schema } from "../validation/schema.ts";
import {
  assertCoercePlacement,
  assertFilePlacement,
  describedSchema,
} from "./declaration-checks.ts";
import type { SseOutput } from "./outputs.ts";

const HEADER_FIELD_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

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
    if (!HEADER_FIELD_NAME.test(name)) {
      throw new TypeError(`${context} declares input.headers with an invalid header name: ${name}`);
    }
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      throw new TypeError(
        `${context} declares input.headers with the header "${lower}" more than once: header names are case-insensitive`,
      );
    }
    seen.add(lower);
  }
  assertFilePlacement("headers", description, context);
}

export function assertSseDeclaration(output: SseOutput, method: string, context: string): void {
  if (method !== "GET") {
    throw new TypeError(
      `${context} declares sse events: sse endpoints must use GET, because clients subscribe with EventSource`,
    );
  }
  const entries = Object.entries(output.events);
  if (entries.length === 0) {
    throw new TypeError(
      `${context} declares sse with no events: declare at least one event schema`,
    );
  }
  for (const [name, schema] of entries) {
    if (name === "error") {
      throw new TypeError(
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
