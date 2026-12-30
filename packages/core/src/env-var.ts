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

function stringSpec(
  options: StringEnvVarOptions,
): EnvVarSpec<string | undefined, "client" | undefined> {
  checkCommon("string", options, [
    "default",
    "developmentDefault",
    "expose",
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

function numberSpec(
  options: NumberEnvVarOptions,
): EnvVarSpec<number | undefined, "client" | undefined> {
  checkCommon("number", options, [
    "default",
    "developmentDefault",
    "expose",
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

function booleanSpec(
  options: EnvVarOptions<boolean>,
): EnvVarSpec<boolean | undefined, "client" | undefined> {
  checkCommon("boolean", options, ["default", "developmentDefault", "expose", "optional"]);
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

function urlSpec(
  options: EnvVarOptions<string>,
): EnvVarSpec<string | undefined, "client" | undefined> {
  checkCommon("url", options, ["default", "developmentDefault", "expose", "optional"]);
  for (const candidate of [options.default, options.developmentDefault]) {
    if (candidate !== undefined && "error" in validateUrl("default", candidate)) {
      throw new Error("env var url default does not satisfy the declared constraints");
    }
  }
  return makeSpec({ kind: "url", options, parseValue: validateUrl });
}

function enumSpec(
  values: readonly string[],
  options: EnvVarOptions<string>,
): EnvVarSpec<string, "client" | undefined> {
  checkCommon("enum", options, ["default", "developmentDefault", "expose", "optional"]);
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
  if ("expose" in spec) {
    throw new Error("env var secret cannot declare expose: secrets stay on the server");
  }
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

function booleanVar(
  options: EnvVarOptions<boolean> & { expose: "client"; optional: true },
): EnvVarSpec<boolean | undefined, "client">;
function booleanVar(
  options: EnvVarOptions<boolean> & { expose: "client" },
): EnvVarSpec<boolean, "client">;
function booleanVar(
  options: EnvVarOptions<boolean> & { optional: true },
): EnvVarSpec<boolean | undefined>;
function booleanVar(options?: EnvVarOptions<boolean>): EnvVarSpec<boolean>;
function booleanVar(
  options: EnvVarOptions<boolean> = {},
): EnvVarSpec<boolean | undefined, "client" | undefined> {
  return booleanSpec(options);
}

function enumVar(
  values: readonly string[],
  options: EnvVarOptions<string> & { expose: "client"; optional: true },
): EnvVarSpec<string | undefined, "client">;
function enumVar(
  values: readonly string[],
  options: EnvVarOptions<string> & { expose: "client" },
): EnvVarSpec<string, "client">;
function enumVar(
  values: readonly string[],
  options: EnvVarOptions<string> & { optional: true },
): EnvVarSpec<string | undefined>;
function enumVar(values: readonly string[], options?: EnvVarOptions<string>): EnvVarSpec<string>;
function enumVar(
  values: readonly string[],
  options: EnvVarOptions<string> = {},
): EnvVarSpec<string | undefined, "client" | undefined> {
  return enumSpec(values, options);
}

function numberVar(
  options: NumberEnvVarOptions & { expose: "client"; optional: true },
): EnvVarSpec<number | undefined, "client">;
function numberVar(
  options: NumberEnvVarOptions & { expose: "client" },
): EnvVarSpec<number, "client">;
function numberVar(
  options: NumberEnvVarOptions & { optional: true },
): EnvVarSpec<number | undefined>;
function numberVar(options?: NumberEnvVarOptions): EnvVarSpec<number>;
function numberVar(
  options: NumberEnvVarOptions = {},
): EnvVarSpec<number | undefined, "client" | undefined> {
  return numberSpec(options);
}

function stringVar(
  options: StringEnvVarOptions & { expose: "client"; optional: true },
): EnvVarSpec<string | undefined, "client">;
function stringVar(
  options: StringEnvVarOptions & { expose: "client" },
): EnvVarSpec<string, "client">;
function stringVar(
  options: StringEnvVarOptions & { optional: true },
): EnvVarSpec<string | undefined>;
function stringVar(options?: StringEnvVarOptions): EnvVarSpec<string>;
function stringVar(
  options: StringEnvVarOptions = {},
): EnvVarSpec<string | undefined, "client" | undefined> {
  return stringSpec(options);
}

function urlVar(
  options: EnvVarOptions<string> & { expose: "client"; optional: true },
): EnvVarSpec<string | undefined, "client">;
function urlVar(
  options: EnvVarOptions<string> & { expose: "client" },
): EnvVarSpec<string, "client">;
function urlVar(
  options: EnvVarOptions<string> & { optional: true },
): EnvVarSpec<string | undefined>;
function urlVar(options?: EnvVarOptions<string>): EnvVarSpec<string>;
function urlVar(
  options: EnvVarOptions<string> = {},
): EnvVarSpec<string | undefined, "client" | undefined> {
  return urlSpec(options);
}

export const envVar = {
  boolean: booleanVar,
  enum: enumVar,
  number: numberVar,
  secret: secretSpec,
  string: stringVar,
  url: urlVar,
};
