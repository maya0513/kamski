import type { SchemaDescription } from "./description.ts";

export type { SchemaDescription } from "./description.ts";

export type PathSegment = string | number;

export interface Issue {
  path: PathSegment[];
  code: string;
  message: string;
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

export function failure(
  path: readonly PathSegment[],
  code: string,
  message: string,
): Result<never> {
  return { ok: false, issues: [{ path: [...path], code, message }] };
}

export function fieldName(path: readonly PathSegment[]): string {
  const last = path.at(-1);
  return last === undefined ? "値" : String(last);
}

export interface StringOptions {
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
}

function assertLengthOption(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
}

function assertFiniteOption(name: string, value: number | undefined): void {
  if (value !== undefined && !Number.isFinite(value)) {
    throw new TypeError(`${name} must be finite`);
  }
}

export function string(options: StringOptions = {}): Schema<string> {
  assertLengthOption("minLength", options.minLength);
  assertLengthOption("maxLength", options.maxLength);
  if (
    options.minLength !== undefined &&
    options.maxLength !== undefined &&
    options.minLength > options.maxLength
  ) {
    throw new TypeError("minLength must not exceed maxLength");
  }
  return makeSchema(
    (value, path) => {
      if (typeof value !== "string") {
        return failure(path, "not_a_string", `${fieldName(path)} は文字列でなければなりません`);
      }
      if (options.minLength !== undefined && value.length < options.minLength) {
        return failure(
          path,
          "too_short",
          `${fieldName(path)} は ${options.minLength} 文字以上でなければなりません`,
        );
      }
      if (options.maxLength !== undefined && value.length > options.maxLength) {
        return failure(
          path,
          "too_long",
          `${fieldName(path)} は ${options.maxLength} 文字以下でなければなりません`,
        );
      }
      const { pattern } = options;
      if (pattern !== undefined) {
        const savedLastIndex = pattern.lastIndex;
        pattern.lastIndex = 0;
        const matches = pattern.test(value);
        pattern.lastIndex = savedLastIndex;
        if (!matches) {
          return failure(path, "pattern_mismatch", `${fieldName(path)} は形式が正しくありません`);
        }
      }
      return { ok: true, value };
    },
    {
      kind: "string",
      ...(options.minLength === undefined ? {} : { minLength: options.minLength }),
      ...(options.maxLength === undefined ? {} : { maxLength: options.maxLength }),
      ...(options.pattern === undefined ? {} : { pattern: options.pattern.source }),
    },
  );
}

export interface NumberOptions {
  int?: boolean;
  min?: number;
  max?: number;
}

function checkNumber(
  value: number,
  options: NumberOptions,
  path: readonly PathSegment[],
): Result<number> {
  if (options.int === true && !Number.isInteger(value)) {
    return failure(path, "not_an_integer", `${fieldName(path)} は整数でなければなりません`);
  }
  if (options.min !== undefined && value < options.min) {
    return failure(
      path,
      "too_small",
      `${fieldName(path)} は ${options.min} 以上でなければなりません`,
    );
  }
  if (options.max !== undefined && value > options.max) {
    return failure(
      path,
      "too_big",
      `${fieldName(path)} は ${options.max} 以下でなければなりません`,
    );
  }
  return { ok: true, value };
}

function numberDescription(
  kind: "number" | "coerce-number",
  options: NumberOptions,
): SchemaDescription {
  return {
    kind,
    ...(options.int === undefined ? {} : { int: options.int }),
    ...(options.min === undefined ? {} : { min: options.min }),
    ...(options.max === undefined ? {} : { max: options.max }),
  };
}

function assertNumberOptions(options: NumberOptions): void {
  assertFiniteOption("min", options.min);
  assertFiniteOption("max", options.max);
  if (options.min !== undefined && options.max !== undefined && options.min > options.max) {
    throw new TypeError("min must not exceed max");
  }
}

export function number(options: NumberOptions = {}): Schema<number> {
  assertNumberOptions(options);
  return makeSchema(
    (value, path) => {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return failure(path, "not_a_number", `${fieldName(path)} は数値でなければなりません`);
      }
      return checkNumber(value, options, path);
    },
    numberDescription("number", options),
  );
}

export function boolean(): Schema<boolean> {
  return makeSchema(
    (value, path) => {
      if (typeof value !== "boolean") {
        return failure(path, "not_a_boolean", `${fieldName(path)} は真偽値でなければなりません`);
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
        return failure(path, "not_null", `${fieldName(path)} は null でなければなりません`);
      }
      return { ok: true, value };
    },
    { kind: "null" },
  );
}

export function literal<V extends string | number | boolean>(expected: V): Schema<V> {
  if (typeof expected === "number" && !Number.isFinite(expected)) {
    throw new TypeError("literal number must be finite");
  }
  return makeSchema(
    (value, path) => {
      if (value !== expected) {
        return failure(
          path,
          "not_a_literal",
          `${fieldName(path)} は ${JSON.stringify(expected)} でなければなりません`,
        );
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
          return failure(path, "not_a_string", `${fieldName(path)} は文字列でなければなりません`);
        }
        const trimmed = value.trim();
        if (trimmed === "true" || trimmed === "on") {
          return { ok: true, value: true };
        }
        if (trimmed === "false" || trimmed === "off") {
          return { ok: true, value: false };
        }
        return failure(path, "not_a_boolean", `${fieldName(path)} は真偽値でなければなりません`);
      },
      { kind: "coerce-boolean" },
    ),
  number: (options: NumberOptions = {}): StandardSchema<number, string> => {
    assertNumberOptions(options);
    return makeSchema<number, string>(
      (value, path) => {
        if (typeof value !== "string") {
          return failure(path, "not_a_string", `${fieldName(path)} は文字列でなければなりません`);
        }
        const trimmed = value.trim();
        if (trimmed === "") {
          return failure(path, "not_a_number", `${fieldName(path)} は数値でなければなりません`);
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
          return failure(path, "not_a_number", `${fieldName(path)} は数値でなければなりません`);
        }
        return checkNumber(parsed, options, path);
      },
      numberDescription("coerce-number", options),
    );
  },
};
