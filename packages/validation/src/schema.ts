import type { SchemaDescription } from "./description.ts";
import {
  validationMessage,
  type ValidationMessageCode,
  type ValidationMessageParams,
} from "./messages.ts";

export type { SchemaDescription } from "./description.ts";

export type PathSegment = string | number;

export interface Issue {
  path: PathSegment[];
  code: string;
  message: string;
  params?: ValidationMessageParams;
}

export type Result<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };

export interface StandardIssue {
  readonly message: string;
  readonly path?: readonly PathSegment[];
}

export type StandardResult<T> =
  | { readonly value: T }
  | { readonly issues: readonly StandardIssue[] };

export interface StandardSchemaProps<Input, Output> {
  readonly version: 1;
  readonly vendor: "kamski";
  readonly types?: { readonly input: Input; readonly output: Output };
  validate(value: unknown): StandardResult<Output>;
}

export interface Schema<T> {
  readonly _output?: T;
  readonly "~standard": StandardSchemaProps<T, T>;
  readonly isOptional?: boolean;
  readonly description?: SchemaDescription;
  run(value: unknown): Result<T>;
  runAt(value: unknown, path: readonly PathSegment[]): Result<T>;
}

export type StandardSchema<T, I> = Schema<T> & {
  readonly _input?: I;
  readonly "~standard": StandardSchemaProps<I, T>;
};

export interface OptionalSchema<T, I = T> extends StandardSchema<T | undefined, I | undefined> {
  readonly isOptional: true;
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

export type InferInput<S> = S extends { readonly _input?: infer I }
  ? unknown extends I
    ? Infer<S>
    : I
  : Infer<S>;

type Check<T> = (value: unknown, path: readonly PathSegment[]) => Result<T>;

function toStandardIssue(issue: Issue): StandardIssue {
  return issue.path.length === 0
    ? { message: issue.message }
    : { message: issue.message, path: [...issue.path] };
}

const EMPTY_PATH: readonly PathSegment[] = Object.freeze([]);

export function makeSchema<T, I = T>(
  check: Check<T>,
  description?: SchemaDescription,
): StandardSchema<T, I> {
  return {
    "~standard": {
      validate: (value: unknown): StandardResult<T> => {
        const result = check(value, EMPTY_PATH);
        return result.ok ? { value: result.value } : { issues: result.issues.map(toStandardIssue) };
      },
      vendor: "kamski",
      version: 1,
    },
    ...(description === undefined ? {} : { description }),
    run: (value: unknown): Result<T> => check(value, EMPTY_PATH),
    runAt: check,
  };
}

export function issueFor(
  path: readonly PathSegment[],
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): Issue {
  return { path: [...path], code, message: validationMessage(code, params), params };
}

export function failure(
  path: readonly PathSegment[],
  code: ValidationMessageCode,
  params: ValidationMessageParams,
): Result<never> {
  return { ok: false, issues: [issueFor(path, code, params)] };
}

export function lengthFailure(
  path: readonly PathSegment[],
  length: number,
  minLength: number | undefined,
  maxLength: number | undefined,
  tooShort: ValidationMessageCode,
  tooLong: ValidationMessageCode,
): Result<never> | null {
  if (minLength !== undefined && length < minLength) {
    return failure(path, tooShort, { field: fieldName(path), minLength });
  }
  if (maxLength !== undefined && length > maxLength) {
    return failure(path, tooLong, { field: fieldName(path), maxLength });
  }
  return null;
}

export function setOwn(record: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(record, key, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    });
  } else {
    record[key] = value;
  }
}

export const MAX_ISSUES = 100;

export function appendIssues(issues: Issue[] | null, next: readonly Issue[]): Issue[] {
  const merged = issues ?? [];
  const room = MAX_ISSUES - merged.length;
  let added = 0;
  for (const issue of next) {
    if (added >= room) {
      break;
    }
    merged.push(issue);
    added += 1;
  }
  return merged;
}

export function fieldName(path: readonly PathSegment[]): string {
  const last = path.at(-1);
  return last === undefined ? "value" : String(last);
}

export interface StringOptions {
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
}

export function assertNonNegativeIntegerOption(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
}

export function assertLengthOptions(
  name: string,
  minLength: number | undefined,
  maxLength: number | undefined,
): void {
  assertNonNegativeIntegerOption(`${name} minLength`, minLength);
  assertNonNegativeIntegerOption(`${name} maxLength`, maxLength);
  if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
    throw new TypeError(`${name} minLength must not exceed maxLength`);
  }
}

function assertFiniteOption(name: string, value: number | undefined): void {
  if (value !== undefined && !Number.isFinite(value)) {
    throw new TypeError(`${name} must be finite`);
  }
}

function matchesStatefulPattern(pattern: RegExp, value: string): boolean {
  const savedLastIndex = pattern.lastIndex;
  pattern.lastIndex = 0;
  const matches = pattern.test(value);
  pattern.lastIndex = savedLastIndex;
  return matches;
}

export function string(options: StringOptions = {}): Schema<string> {
  const { maxLength, minLength, pattern } = options;
  assertLengthOptions("v.string", minLength, maxLength);
  const statefulPattern = pattern !== undefined && (pattern.global || pattern.sticky);
  return makeSchema(
    (value, path) => {
      if (typeof value !== "string") {
        return failure(path, "not_a_string", { field: fieldName(path) });
      }
      const length = lengthFailure(
        path,
        value.length,
        minLength,
        maxLength,
        "string_too_short",
        "string_too_long",
      );
      if (length !== null) {
        return length;
      }
      if (
        pattern !== undefined &&
        !(statefulPattern ? matchesStatefulPattern(pattern, value) : pattern.test(value))
      ) {
        return failure(path, "pattern_mismatch", { field: fieldName(path) });
      }
      return { ok: true, value };
    },
    {
      kind: "string",
      ...(minLength === undefined ? {} : { minLength }),
      ...(maxLength === undefined ? {} : { maxLength }),
      ...(pattern === undefined ? {} : { pattern: pattern.source }),
    },
  );
}

export interface NumberOptions {
  int?: boolean;
  min?: number;
  max?: number;
}

interface ResolvedNumberOptions {
  int: boolean | undefined;
  min: number | undefined;
  max: number | undefined;
}

function checkNumber(
  value: number,
  resolved: ResolvedNumberOptions,
  path: readonly PathSegment[],
): Result<number> {
  const { int, max, min } = resolved;
  if (int === true && !Number.isInteger(value)) {
    return failure(path, "not_an_integer", { field: fieldName(path) });
  }
  if (min !== undefined && value < min) {
    return failure(path, "too_small", { field: fieldName(path), min });
  }
  if (max !== undefined && value > max) {
    return failure(path, "too_big", { field: fieldName(path), max });
  }
  return { ok: true, value };
}

function numberDescription(
  kind: "number" | "coerce-number",
  resolved: ResolvedNumberOptions,
): SchemaDescription {
  const { int, max, min } = resolved;
  return {
    kind,
    ...(int === undefined ? {} : { int }),
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  };
}

function resolveNumberOptions(options: NumberOptions): ResolvedNumberOptions {
  const { int, max, min } = options;
  assertFiniteOption("v.number min", min);
  assertFiniteOption("v.number max", max);
  if (min !== undefined && max !== undefined && min > max) {
    throw new TypeError("v.number min must not exceed max");
  }
  return { int, max, min };
}

export function number(options: NumberOptions = {}): Schema<number> {
  const resolved = resolveNumberOptions(options);
  return makeSchema(
    (value, path) => {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return failure(path, "not_a_number", { field: fieldName(path) });
      }
      return checkNumber(value, resolved, path);
    },
    numberDescription("number", resolved),
  );
}

export function boolean(): Schema<boolean> {
  return makeSchema(
    (value, path) => {
      if (typeof value !== "boolean") {
        return failure(path, "not_a_boolean", { field: fieldName(path) });
      }
      return { ok: true, value };
    },
    { kind: "boolean" },
  );
}

export function nullSchema(): Schema<null> {
  return makeSchema(
    (value, path) => {
      if (value !== null) {
        return failure(path, "not_null", { field: fieldName(path) });
      }
      return { ok: true, value };
    },
    { kind: "null" },
  );
}

export function literal<V extends string | number | boolean>(expected: V): Schema<V> {
  if (typeof expected === "number" && !Number.isFinite(expected)) {
    throw new TypeError("v.literal number must be finite");
  }
  return makeSchema(
    (value, path) => {
      if (value !== expected) {
        return failure(path, "not_a_literal", {
          expected: JSON.stringify(expected),
          field: fieldName(path),
        });
      }
      return { ok: true, value: expected };
    },
    { kind: "literal", value: expected },
  );
}

declare const fileValueBrand: unique symbol;

export type FileValueBrand = typeof fileValueBrand;

export interface FileValue {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
  readonly [fileValueBrand]?: true;
}

export interface FileOptions {
  maxSize?: number;
  types?: readonly string[];
}

export const coerce: {
  boolean(): StandardSchema<boolean, string>;
  number(options?: NumberOptions): StandardSchema<number, string>;
} = {
  boolean: (): StandardSchema<boolean, string> =>
    makeSchema<boolean, string>(
      (value, path) => {
        if (typeof value !== "string") {
          return failure(path, "not_a_string", { field: fieldName(path) });
        }
        const trimmed = value.trim();
        if (trimmed === "true" || trimmed === "on") {
          return { ok: true, value: true };
        }
        if (trimmed === "false" || trimmed === "off") {
          return { ok: true, value: false };
        }
        return failure(path, "not_a_boolean", { field: fieldName(path) });
      },
      { kind: "coerce-boolean" },
    ),
  number: (options: NumberOptions = {}): StandardSchema<number, string> => {
    const resolved = resolveNumberOptions(options);
    return makeSchema<number, string>(
      (value, path) => {
        if (typeof value !== "string") {
          return failure(path, "not_a_string", { field: fieldName(path) });
        }
        const trimmed = value.trim();
        if (trimmed === "") {
          return failure(path, "not_a_number", { field: fieldName(path) });
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
          return failure(path, "not_a_number", { field: fieldName(path) });
        }
        return checkNumber(parsed, resolved, path);
      },
      numberDescription("coerce-number", resolved),
    );
  },
};
