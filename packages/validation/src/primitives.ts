import type { SchemaDescription } from "./description.ts";
import { isCalendarDate, isEmailAddress, scalarLength } from "./formats.ts";
import {
  appendIssues,
  fieldName,
  issueFor,
  makeSchema,
  type Issue,
  type PathSegment,
  type Schema,
} from "./schema.ts";

export interface StringOptions {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: RegExp;
}

export interface NumberOptions {
  readonly int?: boolean;
  readonly min?: number;
  readonly max?: number;
}

export interface ArrayOptions {
  readonly minLength?: number;
  readonly maxLength?: number;
}

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

function assertLengthOption(owner: string, name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new Error(`${owner} ${name} must be a non-negative integer`);
  }
}

export function assertLengthOrder(owner: string, options: ArrayOptions): void {
  assertLengthOption(owner, "minLength", options.minLength);
  assertLengthOption(owner, "maxLength", options.maxLength);
  if (
    options.minLength !== undefined &&
    options.maxLength !== undefined &&
    options.minLength > options.maxLength
  ) {
    throw new Error(`${owner} minLength must not exceed maxLength`);
  }
}

function assertNumberOptions(owner: string, options: NumberOptions): void {
  if (options.min !== undefined && !Number.isFinite(options.min)) {
    throw new Error(`${owner} min must be finite`);
  }
  if (options.max !== undefined && !Number.isFinite(options.max)) {
    throw new Error(`${owner} max must be finite`);
  }
  if (options.min !== undefined && options.max !== undefined && options.min > options.max) {
    throw new Error(`${owner} min must not exceed max`);
  }
}

function numberDescription(
  kind: "number" | "coerce-number",
  options: NumberOptions,
): SchemaDescription {
  return {
    kind,
    ...(options.int === true ? { int: true as const } : {}),
    ...(options.min === undefined ? {} : { min: options.min }),
    ...(options.max === undefined ? {} : { max: options.max }),
  };
}

function numberIssues(
  value: number,
  path: readonly PathSegment[],
  options: NumberOptions,
): Issue[] {
  const field = fieldName(path);
  let issues: Issue[] = [];
  if (options.int === true && !Number.isInteger(value)) {
    issues = appendIssues(issues, [issueFor(path, "not_an_integer", { field })]);
  }
  if (options.min !== undefined && value < options.min) {
    issues = appendIssues(issues, [issueFor(path, "too_small", { field, min: options.min })]);
  }
  if (options.max !== undefined && value > options.max) {
    issues = appendIssues(issues, [issueFor(path, "too_big", { field, max: options.max })]);
  }
  return issues;
}

export function stringSchema(options: StringOptions = {}): Schema<string, string> {
  assertLengthOrder("v.string", options);
  const { maxLength, minLength, pattern } = options;
  return makeSchema<string, string>(
    (value, path) => {
      const field = fieldName(path);
      if (typeof value !== "string") {
        return { issues: [issueFor(path, "not_a_string", { field })], ok: false };
      }
      const length = scalarLength(value);
      let issues: Issue[] = [];
      if (minLength !== undefined && length < minLength) {
        issues = appendIssues(issues, [issueFor(path, "string_too_short", { field, minLength })]);
      }
      if (maxLength !== undefined && length > maxLength) {
        issues = appendIssues(issues, [issueFor(path, "string_too_long", { field, maxLength })]);
      }
      if (pattern !== undefined && !new RegExp(pattern.source, pattern.flags).test(value)) {
        issues = appendIssues(issues, [issueFor(path, "pattern_mismatch", { field })]);
      }
      return issues.length === 0 ? { ok: true, value } : { issues, ok: false };
    },
    {
      kind: "string",
      ...(minLength === undefined ? {} : { minLength }),
      ...(maxLength === undefined ? {} : { maxLength }),
      ...(pattern === undefined ? {} : { pattern: pattern.source }),
    },
  );
}

export function numberSchema(options: NumberOptions = {}): Schema<number, number> {
  assertNumberOptions("v.number", options);
  const snapshot = { ...options };
  return makeSchema<number>(
    (value, path) => {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return { issues: [issueFor(path, "not_a_number", { field: fieldName(path) })], ok: false };
      }
      const issues = numberIssues(value, path, snapshot);
      return issues.length === 0 ? { ok: true, value } : { issues, ok: false };
    },
    numberDescription("number", snapshot),
  );
}

export function booleanSchema(): Schema<boolean, boolean> {
  return makeSchema<boolean, boolean>(
    (value, path) =>
      typeof value === "boolean"
        ? { ok: true, value }
        : { issues: [issueFor(path, "not_a_boolean", { field: fieldName(path) })], ok: false },
    { kind: "boolean" },
  );
}

export function nullSchema(): Schema<null, null> {
  return makeSchema<null, null>(
    (value, path) =>
      value === null
        ? { ok: true, value }
        : { issues: [issueFor(path, "not_null", { field: fieldName(path) })], ok: false },
    { kind: "null" },
  );
}

export function literalSchema<const T extends string | number | boolean>(value: T): Schema<T, T> {
  const nonFinite = typeof value === "number" && !Number.isFinite(value);
  if (nonFinite) {
    throw new Error("v.literal number must be finite");
  }
  return makeSchema<T, T>(
    (input, path) =>
      input === value
        ? { ok: true, value }
        : {
            issues: [
              issueFor(path, "not_a_literal", {
                expected: JSON.stringify(value),
                field: fieldName(path),
              }),
            ],
            ok: false,
          },
    { kind: "literal", value },
  );
}

export function emailSchema(): Schema<
  string,
  string,
  { format: "email"; kind: "string"; maxLength: 254 }
> {
  return makeSchema<string, string, { format: "email"; kind: "string"; maxLength: 254 }>(
    (value, path) => {
      if (typeof value !== "string") {
        return { issues: [issueFor(path, "not_a_string", { field: fieldName(path) })], ok: false };
      }
      return isEmailAddress(value)
        ? { ok: true, value }
        : { issues: [issueFor(path, "invalid_email", { field: fieldName(path) })], ok: false };
    },
    { format: "email", kind: "string", maxLength: 254 },
  );
}

export function dateSchema(): Schema<
  string,
  string,
  { format: "date"; kind: "string"; maxLength: 10 }
> {
  return makeSchema<string, string, { format: "date"; kind: "string"; maxLength: 10 }>(
    (value, path) => {
      if (typeof value !== "string") {
        return { issues: [issueFor(path, "not_a_string", { field: fieldName(path) })], ok: false };
      }
      return isCalendarDate(value)
        ? { ok: true, value }
        : { issues: [issueFor(path, "invalid_date", { field: fieldName(path) })], ok: false };
    },
    { format: "date", kind: "string", maxLength: 10 },
  );
}

export function coerceNumberSchema(options: NumberOptions = {}): Schema<number, string> {
  assertNumberOptions("v.coerce.number", options);
  const snapshot = { ...options };
  return makeSchema<number, string>(
    (value, path) => {
      const field = fieldName(path);
      if (typeof value !== "string") {
        return { issues: [issueFor(path, "not_a_string", { field })], ok: false };
      }
      const trimmed = value.trim();
      const parsed = DECIMAL.test(trimmed) ? Number(trimmed) : Number.NaN;
      if (!Number.isFinite(parsed)) {
        return { issues: [issueFor(path, "not_a_number", { field })], ok: false };
      }
      const issues = numberIssues(parsed, path, snapshot);
      return issues.length === 0 ? { ok: true, value: parsed } : { issues, ok: false };
    },
    numberDescription("coerce-number", snapshot),
  );
}

export function coerceBooleanSchema(): Schema<boolean, string> {
  return makeSchema<boolean, string>(
    (value, path) => {
      const field = fieldName(path);
      if (typeof value !== "string") {
        return { issues: [issueFor(path, "not_a_string", { field })], ok: false };
      }
      const trimmed = value.trim();
      if (trimmed === "true" || trimmed === "on") {
        return { ok: true, value: true };
      }
      if (trimmed === "false" || trimmed === "off") {
        return { ok: true, value: false };
      }
      return { issues: [issueFor(path, "not_a_boolean", { field })], ok: false };
    },
    { kind: "coerce-boolean" },
  );
}
