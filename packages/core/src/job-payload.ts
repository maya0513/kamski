import type { Issue, Schema } from "@kamski-js/validation";
import { errorMessage } from "./error.ts";

export const MAX_JOB_MESSAGE_BYTES = 131_072;

const PAYLOAD_ERROR_BRAND = Symbol.for("kamski.jobPayloadError");

export interface JobPayloadError extends Error {
  readonly [PAYLOAD_ERROR_BRAND]: true;
  readonly issues?: readonly Issue[];
}

function payloadError(message: string, issues?: readonly Issue[]): JobPayloadError {
  const error = new Error(message) as JobPayloadError;
  error.name = "JobPayloadError";
  Object.defineProperty(error, PAYLOAD_ERROR_BRAND, { value: true });
  if (issues !== undefined) {
    Object.defineProperty(error, "issues", {
      value: Object.freeze(issues.map((issue) => Object.freeze({ ...issue }))),
    });
  }
  return error;
}

export function isJobPayloadError(value: unknown): value is JobPayloadError {
  return value instanceof Error && Reflect.get(value, PAYLOAD_ERROR_BRAND) === true;
}

export function assertPayloadSchema(name: string, schema: unknown): Schema<unknown> {
  if (
    typeof schema !== "object" ||
    schema === null ||
    typeof (schema as Schema<unknown>).run !== "function"
  ) {
    throw new TypeError(
      `job "${name}" must declare a payload schema: { payload: v.null(), handler } for a job without a payload, or { payload: v.object({ ... }), handler }`,
    );
  }
  return schema as Schema<unknown>;
}

function hasLoneSurrogate(text: string): boolean {
  for (const char of text) {
    if (char.length === 1 && char >= "\uD800" && char <= "\uDFFF") {
      return true;
    }
  }
  return false;
}

function canonicalize(name: string, value: unknown): string {
  const ancestors = new Set<object>();
  const visitScalar = (current: unknown, path: string): string | null => {
    if (current === null) {
      return "null";
    }
    if (typeof current === "boolean") {
      return current ? "true" : "false";
    }
    if (typeof current === "number") {
      if (!Number.isFinite(current)) {
        throw payloadError(`job "${name}" payload at ${path} is not a finite JSON number`);
      }
      return JSON.stringify(current);
    }
    if (typeof current === "string") {
      if (hasLoneSurrogate(current)) {
        throw payloadError(
          `job "${name}" payload at ${path} contains lone surrogates and is not JSON data`,
        );
      }
      return JSON.stringify(current);
    }
    if (typeof current !== "object") {
      throw payloadError(`job "${name}" payload at ${path} is not JSON data`);
    }
    return null;
  };
  const visitArray = (current: unknown[], path: string, depth: number): string => {
    if (Object.getPrototypeOf(current) !== Array.prototype) {
      throw payloadError(`job "${name}" payload at ${path} is not a plain JSON array`);
    }
    for (const key of Object.keys(current)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 0 || String(index) !== key) {
        throw payloadError(
          `job "${name}" payload at ${path} has a non-index field "${key}" that JSON would drop`,
        );
      }
    }
    const items: string[] = [];
    for (let index = 0; index < current.length; index += 1) {
      if (!Object.hasOwn(current, index)) {
        throw payloadError(
          `job "${name}" payload at ${path}[${index}] is missing: sparse arrays do not cross a queue`,
        );
      }
      items.push(visit(current[index], `${path}[${index}]`, depth + 1));
    }
    return `[${items.join(",")}]`;
  };
  const visitObject = (current: object, path: string, depth: number): string => {
    const proto: unknown = Object.getPrototypeOf(current);
    if (proto !== Object.prototype && proto !== null) {
      throw payloadError(`job "${name}" payload at ${path} is not a plain JSON object`);
    }
    const parts: string[] = [];
    for (const key of Object.keys(current).toSorted()) {
      if (hasLoneSurrogate(key)) {
        throw payloadError(
          `job "${name}" payload at ${path} contains lone surrogates and is not JSON data`,
        );
      }
      const child: unknown = Reflect.get(current, key);
      parts.push(`${JSON.stringify(key)}:${visit(child, `${path}.${key}`, depth + 1)}`);
    }
    return `{${parts.join(",")}}`;
  };
  const visit = (current: unknown, path: string, depth: number): string => {
    const scalar = visitScalar(current, path);
    if (scalar !== null) {
      return scalar;
    }
    const object = current as object;
    if (depth > 128) {
      throw payloadError(`job "${name}" payload at ${path} nests deeper than 128 levels`);
    }
    if (ancestors.has(object)) {
      throw payloadError(`job "${name}" payload at ${path} is circular`);
    }
    if (Object.getOwnPropertySymbols(object).length > 0) {
      throw payloadError(
        `job "${name}" payload at ${path} has a symbol field that JSON would drop`,
      );
    }
    ancestors.add(object);
    try {
      return Array.isArray(object)
        ? visitArray(object, path, depth)
        : visitObject(object, path, depth);
    } finally {
      ancestors.delete(object);
    }
  };
  return visit(value, "$", 1);
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function assertJobMessageSize(name: string, envelope: unknown): void {
  const canonical = canonicalize(name, envelope);
  if (byteLength(canonical) > MAX_JOB_MESSAGE_BYTES) {
    throw payloadError(
      `job "${name}" message is over the ${MAX_JOB_MESSAGE_BYTES} byte job message limit`,
    );
  }
}

export interface ValidatedJobPayload<Value> {
  canonical: string;
  value: Value;
}

function runPayloadSchema<Value>(
  name: string,
  schema: Schema<Value>,
  wire: unknown,
): ReturnType<Schema<Value>["run"]> {
  try {
    return schema.run(wire);
  } catch (error) {
    throw payloadError(
      `job "${name}" payload schema threw instead of validating: ${
        error instanceof Error ? errorMessage(error) : "unknown error"
      }`,
    );
  }
}

function secondCanonicalOf<Value>(name: string, schema: Schema<Value>, snapshot: Value): string {
  try {
    const second = schema.run(snapshot);
    if (!second.ok) {
      throw new Error("mismatch");
    }
    return canonicalize(name, second.value);
  } catch {
    throw payloadError(
      `job "${name}" payload schema output does not match the schema itself: declare the wire payload schema without transforms`,
    );
  }
}

export function validateJobPayload<Value>(
  name: string,
  schema: Schema<Value>,
  input: unknown,
): ValidatedJobPayload<Value> {
  const wire = input === undefined ? null : input;
  const result = runPayloadSchema(name, schema, wire);
  if (!result.ok) {
    const detail = result.issues
      .map((issue) =>
        issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
      )
      .join("; ");
    throw payloadError(
      `job "${name}" payload does not match its declared schema: ${detail}`,
      result.issues,
    );
  }
  const canonical = canonicalize(name, result.value);
  if (byteLength(canonical) > MAX_JOB_MESSAGE_BYTES) {
    throw payloadError(
      `job "${name}" payload is over the ${MAX_JOB_MESSAGE_BYTES} byte job message limit`,
    );
  }
  const snapshot = JSON.parse(canonical) as Value;
  const secondCanonical = secondCanonicalOf(name, schema, snapshot);
  if (secondCanonical !== canonical) {
    throw payloadError(
      `job "${name}" payload schema output does not match the schema itself: declare the wire payload schema without transforms`,
    );
  }
  return { canonical, value: snapshot };
}
