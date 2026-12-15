import { isRecord } from "./record.ts";
import {
  byteLength,
  defineDeferred,
  defineSecret,
  lookupEnv,
  type Deferred,
  type SecretSpec,
} from "./env.ts";

export type EnvVarKind = "string" | "number" | "boolean" | "url" | "enum" | "secret";

export interface EnvVarSpec<T> {
  readonly kind: EnvVarKind;
  readonly valueType?: T;
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

interface EnvVarDeclaration<T> extends EnvVarSpec<T> {
  parse(raw: string): ParseResult<T>;
  readonly fallback:
    | { kind: "required" }
    | { kind: "optional" }
    | { kind: "default"; value: T }
    | { kind: "developmentDefault"; value: T };
  readonly secretName?: string;
}

export interface EnvVarOptions<T> {
  default?: T | undefined;
  developmentDefault?: T | undefined;
  optional?: boolean | undefined;
}

export interface StringEnvVarOptions extends EnvVarOptions<string> {
  minLength?: number | undefined;
  pattern?: RegExp | undefined;
}

export interface NumberEnvVarOptions extends EnvVarOptions<number> {
  int?: boolean | undefined;
  min?: number | undefined;
  max?: number | undefined;
}

type ResolvedEnvVar<T, Options> = Options extends { optional: true } ? T | undefined : T;

function assertKnownOptionKeys(kind: string, options: object, known: readonly string[]): void {
  for (const key of Object.keys(options)) {
    if (!known.includes(key)) {
      throw new TypeError(
        `env var ${kind} has an unknown option "${key}": known options are ${known.join(", ")}`,
      );
    }
  }
}

function fallbackOf<T>(
  kind: string,
  options: EnvVarOptions<T>,
  parse: (raw: string) => ParseResult<T>,
): EnvVarDeclaration<T>["fallback"] {
  const declared = [
    options.default !== undefined,
    options.developmentDefault !== undefined,
    options.optional === true,
  ].filter(Boolean).length;
  if (declared > 1) {
    throw new TypeError(
      `env var ${kind} must declare at most one of default, developmentDefault, and optional`,
    );
  }
  if (options.optional !== undefined && typeof options.optional !== "boolean") {
    throw new TypeError(`env var ${kind} optional must be a boolean`);
  }
  for (const value of [options.default, options.developmentDefault]) {
    if (value !== undefined && !parse(String(value)).ok) {
      throw new TypeError(`env var ${kind} default does not satisfy the declaration`);
    }
  }
  if (options.default !== undefined) {
    return { kind: "default", value: options.default };
  }
  if (options.developmentDefault !== undefined) {
    return { kind: "developmentDefault", value: options.developmentDefault };
  }
  return options.optional === true ? { kind: "optional" } : { kind: "required" };
}

function declareEnvVar<T>(
  kind: EnvVarKind,
  options: EnvVarOptions<T>,
  parse: (raw: string) => ParseResult<T>,
): EnvVarDeclaration<T> {
  return Object.freeze({ fallback: fallbackOf(kind, options, parse), kind, parse });
}

function stringEnvVar(): EnvVarSpec<string>;
function stringEnvVar<Options extends StringEnvVarOptions>(
  options: Options,
): EnvVarSpec<ResolvedEnvVar<string, Options>>;
function stringEnvVar(options: StringEnvVarOptions = {}): EnvVarSpec<string | undefined> {
  assertKnownOptionKeys("string", options, [
    "default",
    "developmentDefault",
    "optional",
    "minLength",
    "pattern",
  ]);
  const { minLength, pattern } = options;
  if (minLength !== undefined && (!Number.isInteger(minLength) || minLength < 0)) {
    throw new TypeError("env var string minLength must be a non-negative integer");
  }
  if (pattern !== undefined && !(pattern instanceof RegExp)) {
    throw new TypeError("env var string pattern must be a RegExp");
  }
  const matcher =
    pattern === undefined
      ? undefined
      : new RegExp(pattern.source, pattern.flags.replaceAll(/[gy]/gu, ""));
  return declareEnvVar("string", options, (raw) => {
    if (minLength !== undefined && raw.length < minLength) {
      return { ok: false, reason: `must be at least ${minLength} characters` };
    }
    if (matcher !== undefined && !matcher.test(raw)) {
      return { ok: false, reason: "must match the declared pattern" };
    }
    return { ok: true, value: raw };
  });
}

const NUMBER_TEXT = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/u;

function numberEnvVar(): EnvVarSpec<number>;
function numberEnvVar<Options extends NumberEnvVarOptions>(
  options: Options,
): EnvVarSpec<ResolvedEnvVar<number, Options>>;
function numberEnvVar(options: NumberEnvVarOptions = {}): EnvVarSpec<number | undefined> {
  assertKnownOptionKeys("number", options, [
    "default",
    "developmentDefault",
    "optional",
    "int",
    "min",
    "max",
  ]);
  const { int, max, min } = options;
  if (int !== undefined && typeof int !== "boolean") {
    throw new TypeError("env var number int must be a boolean");
  }
  for (const [label, bound] of [
    ["min", min],
    ["max", max],
  ] as const) {
    if (bound !== undefined && !Number.isFinite(bound)) {
      throw new TypeError(`env var number ${label} must be a finite number`);
    }
  }
  if (min !== undefined && max !== undefined && min > max) {
    throw new TypeError("env var number min must not exceed max");
  }
  return declareEnvVar("number", options, (raw) => {
    if (!NUMBER_TEXT.test(raw)) {
      return { ok: false, reason: "must be a number" };
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      return { ok: false, reason: "must be a finite number" };
    }
    if (int === true && !Number.isInteger(value)) {
      return { ok: false, reason: "must be an integer" };
    }
    if (min !== undefined && value < min) {
      return { ok: false, reason: `must be at least ${min}` };
    }
    if (max !== undefined && value > max) {
      return { ok: false, reason: `must be at most ${max}` };
    }
    return { ok: true, value };
  });
}

function booleanEnvVar(): EnvVarSpec<boolean>;
function booleanEnvVar<Options extends EnvVarOptions<boolean>>(
  options: Options,
): EnvVarSpec<ResolvedEnvVar<boolean, Options>>;
function booleanEnvVar(options: EnvVarOptions<boolean> = {}): EnvVarSpec<boolean | undefined> {
  assertKnownOptionKeys("boolean", options, ["default", "developmentDefault", "optional"]);
  return declareEnvVar("boolean", options, (raw) => {
    if (raw === "true" || raw === "1") {
      return { ok: true, value: true };
    }
    if (raw === "false" || raw === "0") {
      return { ok: true, value: false };
    }
    return { ok: false, reason: "must be a boolean (true, false, 1, or 0)" };
  });
}

function urlEnvVar(): EnvVarSpec<string>;
function urlEnvVar<Options extends EnvVarOptions<string>>(
  options: Options,
): EnvVarSpec<ResolvedEnvVar<string, Options>>;
function urlEnvVar(options: EnvVarOptions<string> = {}): EnvVarSpec<string | undefined> {
  assertKnownOptionKeys("url", options, ["default", "developmentDefault", "optional"]);
  return declareEnvVar("url", options, (raw) =>
    URL.canParse(raw) ? { ok: true, value: raw } : { ok: false, reason: "must be an absolute URL" },
  );
}

function enumEnvVar<Values extends readonly string[]>(values: Values): EnvVarSpec<Values[number]>;
function enumEnvVar<
  Values extends readonly string[],
  Options extends EnvVarOptions<Values[number]>,
>(values: Values, options: Options): EnvVarSpec<ResolvedEnvVar<Values[number], Options>>;
function enumEnvVar(
  values: readonly string[],
  options: EnvVarOptions<string> = {},
): EnvVarSpec<string | undefined> {
  assertKnownOptionKeys("enum", options, ["default", "developmentDefault", "optional"]);
  if (
    !Array.isArray(values) ||
    values.length === 0 ||
    values.some((value) => typeof value !== "string" || value.length === 0) ||
    new Set(values).size !== values.length
  ) {
    throw new TypeError("env var enum values must be distinct non-empty strings");
  }
  const allowed = new Set<string>(values);
  return declareEnvVar("enum", options, (raw) =>
    allowed.has(raw)
      ? { ok: true, value: raw }
      : { ok: false, reason: `must be one of ${values.join(", ")}` },
  );
}

function secretEnvVar(spec: SecretSpec): EnvVarSpec<string> {
  const declared = defineSecret(spec);
  const declaration: EnvVarDeclaration<string> = {
    fallback: { kind: "developmentDefault", value: declared.developmentDefault },
    kind: "secret",
    parse: (raw) =>
      byteLength(raw) >= 32
        ? { ok: true, value: raw }
        : { ok: false, reason: "must be at least 32 bytes" },
    secretName: declared.name,
  };
  return Object.freeze(declaration);
}

export const envVar = {
  boolean: booleanEnvVar,
  enum: enumEnvVar,
  number: numberEnvVar,
  secret: secretEnvVar,
  string: stringEnvVar,
  url: urlEnvVar,
};

export type EnvShape = Record<string, EnvVarSpec<unknown>>;

export interface EnvDeclaration<Shape extends EnvShape> {
  readonly shape: Shape;
}

export type ResolvedEnv<Shape extends EnvShape> = {
  readonly [Key in keyof Shape]: Shape[Key] extends EnvVarSpec<infer T> ? T : never;
};

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export function defineEnv<Shape extends EnvShape>(shape: Shape): EnvDeclaration<Shape> {
  const entries = Object.entries(shape);
  if (entries.length === 0) {
    throw new TypeError("defineEnv requires at least one declared variable");
  }
  for (const [name, spec] of entries) {
    if (!ENV_NAME.test(name)) {
      throw new TypeError(
        `env var name must be letters, digits, and underscores, not starting with a digit: ${name}`,
      );
    }
    const declaration = spec as EnvVarDeclaration<unknown>;
    if (
      !isRecord(spec) ||
      typeof declaration.parse !== "function" ||
      !isRecord(declaration.fallback)
    ) {
      throw new TypeError(`env var ${name} must be declared with envVar.*`);
    }
    if (declaration.secretName !== undefined && declaration.secretName !== name) {
      throw new TypeError(
        `env var ${name} declares the secret ${declaration.secretName}: declare the secret under its own name`,
      );
    }
  }
  return Object.freeze({ shape: Object.freeze({ ...shape }) });
}

export function resolveEnv<Shape extends EnvShape>(
  declaration: EnvDeclaration<Shape>,
  env?: unknown,
): ResolvedEnv<Shape> {
  const resolved: Record<string, unknown> = {},
    problems: string[] = [];
  for (const [name, spec] of Object.entries(declaration.shape)) {
    const declared = spec as EnvVarDeclaration<unknown>,
      { production, value } = lookupEnv(name, env);
    if (value === undefined) {
      const { fallback } = declared;
      if (fallback.kind === "optional") {
        resolved[name] = undefined;
      } else if (fallback.kind === "default") {
        resolved[name] = fallback.value;
      } else if (fallback.kind === "developmentDefault" && !production) {
        resolved[name] = fallback.value;
      } else {
        problems.push(
          fallback.kind === "developmentDefault"
            ? `${name} must be set in production`
            : `${name} must be set`,
        );
      }
    } else {
      const parsed = declared.parse(value);
      if (parsed.ok) {
        resolved[name] = parsed.value;
      } else {
        problems.push(`${name} ${parsed.reason}`);
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `environment declaration is not satisfied:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    );
  }
  return Object.freeze(resolved) as ResolvedEnv<Shape>;
}

export function defineDeferredEnv<Shape extends EnvShape>(
  declaration: EnvDeclaration<Shape>,
): Deferred<ResolvedEnv<Shape>> {
  return defineDeferred((env) => resolveEnv(declaration, env));
}
