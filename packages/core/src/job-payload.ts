import type { Issue, Schema } from "@kamski-js/validation";
import { isRecord } from "./record.ts";

export const MAX_JOB_MESSAGE_BYTES = 131_072;

const MAX_PAYLOAD_DEPTH = 128;
const payloadErrorBrand = Symbol("kamski.jobPayloadError");
const encoder = new TextEncoder();

export interface JobPayloadError extends Error {
  readonly issues: readonly Issue[];
}

export function jobPayloadError(
  name: string,
  detail: string,
  issues: readonly Issue[] = [],
): JobPayloadError {
  const error = new Error(`job "${name}" payload ${detail}`) as JobPayloadError;
  error.name = "JobPayloadError";
  Object.defineProperty(error, "issues", { value: Object.freeze([...issues]) });
  Object.defineProperty(error, payloadErrorBrand, { value: true });
  return error;
}

export function isJobPayloadError(value: unknown): value is JobPayloadError {
  return value instanceof Error && Reflect.get(value, payloadErrorBrand) === true;
}

function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.codePointAt(index) as number;
    if (code >= 55_296 && code <= 57_343) {
      return true;
    }
    if (code > 65_535) {
      index += 1;
    }
  }
  return false;
}

function canonicalString(name: string, value: string, path: string): string {
  if (hasLoneSurrogate(value)) {
    throw jobPayloadError(
      name,
      `at ${path} is not a JSON string: lone surrogates do not cross a queue`,
    );
  }
  return JSON.stringify(value);
}

function canonicalValue(
  name: string,
  value: unknown,
  path: string,
  depth: number,
  seen: Set<object>,
): string {
  if (depth > MAX_PAYLOAD_DEPTH) {
    throw jobPayloadError(name, `at ${path} nests deeper than ${MAX_PAYLOAD_DEPTH} levels`);
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw jobPayloadError(name, `at ${path} is not a finite JSON number`);
    }
    return JSON.stringify(value === 0 ? 0 : value);
  }
  if (typeof value === "string") {
    return canonicalString(name, value, path);
  }
  if (typeof value !== "object") {
    throw jobPayloadError(
      name,
      `at ${path} is not JSON data: payloads cross a queue as JSON, so declare a schema whose output is null, a boolean, a finite number, a string, an array, or a plain object`,
    );
  }
  if (seen.has(value)) {
    throw jobPayloadError(name, `at ${path} is circular and cannot cross a queue`);
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return canonicalArray(name, value, path, depth, seen);
    }
    return canonicalObject(name, value, path, depth, seen);
  } finally {
    seen.delete(value);
  }
}

function canonicalArray(
  name: string,
  value: unknown[],
  path: string,
  depth: number,
  seen: Set<object>,
): string {
  if (Object.getPrototypeOf(value) !== Array.prototype) {
    throw jobPayloadError(name, `at ${path} is not a plain JSON array`);
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw jobPayloadError(name, `at ${path} has a symbol field that JSON would drop`);
  }
  for (const key of Object.keys(value)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= value.length || String(index) !== key) {
      throw jobPayloadError(name, `at ${path} has a non-index field "${key}" that JSON would drop`);
    }
  }
  const parts: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) {
      throw jobPayloadError(
        name,
        `at ${path}[${index}] is missing: sparse arrays do not cross a queue`,
      );
    }
    parts.push(canonicalValue(name, value[index], `${path}[${index}]`, depth + 1, seen));
  }
  return `[${parts.join(",")}]`;
}

function canonicalObject(
  name: string,
  value: object,
  path: string,
  depth: number,
  seen: Set<object>,
): string {
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw jobPayloadError(
      name,
      `at ${path} is not a plain JSON object: class instances, Date, Map, Set, and file values do not cross a queue`,
    );
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw jobPayloadError(name, `at ${path} has a symbol field that JSON would drop`);
  }
  const record = value as Record<string, unknown>,
    parts: string[] = [];
  for (const key of Object.keys(record).toSorted()) {
    parts.push(
      `${canonicalString(name, key, path)}:${canonicalValue(name, record[key], `${path}.${key}`, depth + 1, seen)}`,
    );
  }
  return `{${parts.join(",")}}`;
}

export interface PreparedJobPayload {
  canonical: string;
  payload: unknown;
}

export function canonicalJobPayload(name: string, value: unknown): PreparedJobPayload {
  const canonical = canonicalValue(name, value, "$", 0, new Set());
  if (encoder.encode(canonical).length > MAX_JOB_MESSAGE_BYTES) {
    throw jobPayloadError(
      name,
      `is over the ${MAX_JOB_MESSAGE_BYTES} byte job message limit: pass an identifier and load the data in the handler instead`,
    );
  }
  return { canonical, payload: JSON.parse(canonical) as unknown };
}

function runSchema(
  name: string,
  schema: Schema<unknown>,
  value: unknown,
  threwDetail: string,
): ReturnType<Schema<unknown>["run"]> {
  try {
    return schema.run(value);
  } catch (error) {
    throw jobPayloadError(
      name,
      `${threwDetail}: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
}

const TRANSFORM_DETAIL =
  "schema output does not match the schema itself: a payload schema describes the wire payload, so transforms such as v.coerce are not supported";

export function validateJobPayload(
  name: string,
  schema: Schema<unknown>,
  value: unknown,
): PreparedJobPayload {
  const result = runSchema(
    name,
    schema,
    value === undefined ? null : value,
    "schema threw instead of validating",
  );
  if (!result.ok) {
    const detail = result.issues
      .map((issue) =>
        issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
      )
      .join("; ");
    throw jobPayloadError(name, `does not match its declared schema: ${detail}`, result.issues);
  }
  const prepared = canonicalJobPayload(name, result.value),
    again = runSchema(name, schema, prepared.payload, TRANSFORM_DETAIL);
  if (!again.ok || canonicalJobPayload(name, again.value).canonical !== prepared.canonical) {
    throw jobPayloadError(name, TRANSFORM_DETAIL);
  }
  return prepared;
}

export function assertJobMessageSize(name: string, envelope: Record<string, unknown>): void {
  const canonical = canonicalValue(name, envelope, "$", 0, new Set());
  if (encoder.encode(canonical).length > MAX_JOB_MESSAGE_BYTES) {
    throw jobPayloadError(
      name,
      `message is over the ${MAX_JOB_MESSAGE_BYTES} byte job message limit: pass an identifier and load the data in the handler instead`,
    );
  }
}

export function assertPayloadSchema(name: string, value: unknown): Schema<unknown> {
  if (!isRecord(value) || typeof value.run !== "function") {
    throw new TypeError(
      `job "${name}" must declare a payload schema: { payload: v.null(), handler } for a job without a payload, or { payload: v.object({ ... }), handler }`,
    );
  }
  if (value.isOptional === true) {
    throw new Error(
      `job "${name}" payload schema must not be v.optional(...): undefined does not cross a queue, so declare v.null() or a union with v.null()`,
    );
  }
  return value as unknown as Schema<unknown>;
}
