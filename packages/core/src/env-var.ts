import { defineSecret, type SecretSpec } from "./env.ts";
import {
  checkCommon,
  makeSpec,
  type EnvVarOptions,
  type EnvVarSpec,
  type NumberEnvVarOptions,
  type ParseResult,
  type StringEnvVarOptions,
} from "./env-spec.ts";

function checkedPattern(pattern: RegExp): RegExp {
  const candidate: unknown = pattern;
  if (!(candidate instanceof RegExp)) {
    throw new TypeError("env var string pattern must be a RegExp");
  }
  return new RegExp(candidate.source, candidate.flags.replaceAll(/[gy]/gu, ""));
}

function codePointLength(value: string): number {
  let length = 0;
  const iterator = value[Symbol.iterator]();
  while (iterator.next().done !== true) {
    length += 1;
  }
  return length;
}

function stringSpec(options: StringEnvVarOptions): EnvVarSpec<string> {
  checkCommon("string", options, [
    "default",
    "developmentDefault",
    "optional",
    "minLength",
    "pattern",
  ]);
  if (
    options.minLength !== undefined &&
    (!Number.isInteger(options.minLength) || options.minLength < 0)
  ) {
    throw new Error("env var string minLength must be a non-negative integer");
  }
  const pattern = options.pattern === undefined ? undefined : checkedPattern(options.pattern);
  const validate = (name: string, raw: string): ParseResult<string> => {
    if (options.minLength !== undefined && codePointLength(raw) < options.minLength) {
      return { error: `${name} must be at least ${options.minLength} characters` };
    }
    if (pattern !== undefined && !pattern.test(raw)) {
      return { error: `${name} must match the declared pattern` };
    }
    return { value: raw };
  };
  for (const candidate of [options.default, options.developmentDefault]) {
    if (
      candidate !== undefined &&
      (typeof candidate !== "string" || "error" in validate("default", candidate))
    ) {
      throw new Error("env var string default does not satisfy the declared constraints");
    }
  }
  return makeSpec({ kind: "string", options, parseValue: validate });
}

function numberSpec(options: NumberEnvVarOptions): EnvVarSpec<number> {
  checkCommon("number", options, [
    "default",
    "developmentDefault",
    "optional",
    "int",
    "min",
    "max",
  ]);
  if (options.int !== undefined && typeof options.int !== "boolean") {
    throw new TypeError("env var number int must be a boolean");
  }
  for (const bound of [options.min, options.max]) {
    if (bound !== undefined && !Number.isFinite(bound)) {
      throw new Error("env var number bounds must be a finite number");
    }
  }
  if (options.min !== undefined && options.max !== undefined && options.min > options.max) {
    throw new Error("env var number min must not exceed max");
  }
  const validateNumber = (name: string, value: number): ParseResult<number> => {
    if (!Number.isFinite(value)) {
      return { error: `${name} must be a finite number` };
    }
    if (options.int === true && !Number.isInteger(value)) {
      return { error: `${name} must be an integer` };
    }
    if (options.min !== undefined && value < options.min) {
      return { error: `${name} must be at least ${options.min}` };
    }
    if (options.max !== undefined && value > options.max) {
      return { error: `${name} must be at most ${options.max}` };
    }
    return { value };
  };
  for (const candidate of [options.default, options.developmentDefault]) {
    if (
      candidate !== undefined &&
      (typeof candidate !== "number" || "error" in validateNumber("default", candidate))
    ) {
      throw new Error("env var number default does not satisfy the declared constraints");
    }
  }
  return makeSpec({
    kind: "number",
    options,
    parseValue: (name, raw) => {
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/u.test(raw.trim())) {
        return { error: `${name} must be a number` };
      }
      return validateNumber(name, Number(raw));
    },
  });
}

function booleanSpec(options: EnvVarOptions<boolean>): EnvVarSpec<boolean> {
  checkCommon("boolean", options, ["default", "developmentDefault", "optional"]);
  for (const candidate of [options.default, options.developmentDefault]) {
    if (candidate !== undefined && typeof candidate !== "boolean") {
      throw new TypeError("env var boolean default must be a boolean");
    }
  }
  return makeSpec({
    kind: "boolean",
    options,
    parseValue: (name, raw) => {
      if (raw === "true" || raw === "1") {
        return { value: true };
      }
      if (raw === "false" || raw === "0") {
        return { value: false };
      }
      return { error: `${name} must be a boolean (true, false, 1, or 0)` };
    },
  });
}

function validateUrl(name: string, raw: string): ParseResult<string> {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { error: `${name} must be an absolute URL` };
    }
  } catch {
    return { error: `${name} must be an absolute URL` };
  }
  return { value: raw };
}

function urlSpec(options: EnvVarOptions<string>): EnvVarSpec<string> {
  checkCommon("url", options, ["default", "developmentDefault", "optional"]);
  for (const candidate of [options.default, options.developmentDefault]) {
    if (candidate !== undefined && "error" in validateUrl("default", candidate)) {
      throw new Error("env var url default does not satisfy the declared constraints");
    }
  }
  return makeSpec({ kind: "url", options, parseValue: validateUrl });
}

function enumSpec(values: readonly string[], options: EnvVarOptions<string>): EnvVarSpec<string> {
  checkCommon("enum", options, ["default", "developmentDefault", "optional"]);
  if (
    !Array.isArray(values) ||
    values.length === 0 ||
    values.some((value) => typeof value !== "string" || value === "") ||
    new Set(values).size !== values.length
  ) {
    throw new Error("env var enum values must be distinct non-empty strings");
  }
  const declared = Object.freeze([...values]);
  for (const candidate of [options.default, options.developmentDefault]) {
    if (candidate !== undefined && !declared.includes(candidate)) {
      throw new Error("env var enum default does not satisfy the declared constraints");
    }
  }
  return makeSpec({
    kind: "enum",
    options,
    parseValue: (name, raw) =>
      declared.includes(raw)
        ? { value: raw }
        : { error: `${name} must be one of ${declared.join(", ")}` },
  });
}

function secretSpec(spec: SecretSpec): EnvVarSpec<string> {
  const declared = defineSecret(spec);
  return makeSpec({
    kind: "secret",
    options: { developmentDefault: declared.developmentDefault },
    parseValue: (name, raw) =>
      new TextEncoder().encode(raw).length >= 32
        ? { value: raw }
        : { error: `${name} must be at least 32 bytes` },
    secretName: declared.name,
  });
}

interface EnvVarFactory {
  boolean(options: EnvVarOptions<boolean> & { optional: true }): EnvVarSpec<boolean | undefined>;
  boolean(options?: EnvVarOptions<boolean>): EnvVarSpec<boolean>;
  enum(
    values: readonly string[],
    options: EnvVarOptions<string> & { optional: true },
  ): EnvVarSpec<string | undefined>;
  enum(values: readonly string[], options?: EnvVarOptions<string>): EnvVarSpec<string>;
  number(options: NumberEnvVarOptions & { optional: true }): EnvVarSpec<number | undefined>;
  number(options?: NumberEnvVarOptions): EnvVarSpec<number>;
  secret(spec: SecretSpec): EnvVarSpec<string>;
  string(options: StringEnvVarOptions & { optional: true }): EnvVarSpec<string | undefined>;
  string(options?: StringEnvVarOptions): EnvVarSpec<string>;
  url(options: EnvVarOptions<string> & { optional: true }): EnvVarSpec<string | undefined>;
  url(options?: EnvVarOptions<string>): EnvVarSpec<string>;
}

export const envVar: EnvVarFactory = {
  boolean: (options = {}) => booleanSpec(options),
  enum: (values, options = {}) => enumSpec(values, options),
  number: (options = {}) => numberSpec(options),
  secret: (spec) => secretSpec(spec),
  string: (options = {}) => stringSpec(options),
  url: (options = {}) => urlSpec(options),
};
