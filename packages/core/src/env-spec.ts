import { unknownKeyOf } from "./error.ts";
import { lookupEnv, type EnvResolveOptions, type EnvSource } from "./env.ts";

export type EnvVarKind = "boolean" | "enum" | "number" | "secret" | "string" | "url";

export const SPEC_BRAND = Symbol.for("kamski.envVarSpec");

export interface EnvVarSpec<Value, Expose extends "client" | undefined = undefined> {
  readonly expose?: Expose | undefined;
  readonly kind: EnvVarKind;
  readonly [SPEC_BRAND]: true;
  parse(
    name: string,
    env: EnvSource,
    options?: EnvResolveOptions,
  ): { error?: string | undefined; value?: Value | undefined };
  readonly secretName?: string;
  readonly valueType?: Value;
}

export interface EnvVarOptions<Value> {
  default?: Value;
  developmentDefault?: Value;
  expose?: "client";
  optional?: boolean;
}

export interface StringEnvVarOptions extends EnvVarOptions<string> {
  minLength?: number;
  pattern?: RegExp;
}

export interface NumberEnvVarOptions extends EnvVarOptions<number> {
  int?: boolean;
  max?: number;
  min?: number;
}

export type ParseResult<Value> = { error: string } | { value: Value };
type ParseValue<Value> = (name: string, raw: string) => ParseResult<Value>;

export interface CommonOptions<Value> {
  default?: Value;
  developmentDefault?: Value;
  expose?: "client";
  optional?: boolean;
}

export function checkCommon<Value>(
  kind: EnvVarKind,
  options: CommonOptions<Value>,
  known: readonly string[],
): void {
  const unknown = unknownKeyOf(options, known);
  if (unknown !== undefined) {
    throw new Error(
      `env var ${kind} has an unknown option "${unknown}": known options are ${known.join(", ")}`,
    );
  }
  if (options.optional !== undefined && typeof options.optional !== "boolean") {
    throw new TypeError(`env var ${kind} optional must be a boolean`);
  }
  const expose: unknown = Reflect.get(options, "expose");
  if (expose !== undefined && expose !== "client") {
    throw new Error(`env var ${kind} expose must be "client" when declared`);
  }
  const declared = [
    options.default !== undefined,
    options.developmentDefault !== undefined,
    options.optional === true,
  ].filter(Boolean).length;
  if (declared > 1) {
    throw new Error(
      `env var ${kind} must declare at most one of default, developmentDefault, and optional`,
    );
  }
}

export function makeSpec<Value, Expose extends "client" | undefined = "client" | undefined>(args: {
  kind: EnvVarKind;
  options: CommonOptions<Value> & { expose?: Expose };
  parseValue: ParseValue<Value>;
  secretName?: string;
}): EnvVarSpec<Value, Expose> {
  const { kind, options, parseValue, secretName } = args;
  const spec: EnvVarSpec<Value, Expose> = {
    kind,
    [SPEC_BRAND]: true as const,
    ...(secretName === undefined ? {} : { secretName }),
    parse(
      name: string,
      env: EnvSource,
      resolveOptions?: EnvResolveOptions,
    ): { error?: string | undefined; value?: Value | undefined } {
      const lookup = lookupEnv(name, env, resolveOptions);
      if (lookup.value !== undefined) {
        const parsed = parseValue(name, lookup.value);
        return "error" in parsed ? { error: parsed.error } : { value: parsed.value };
      }
      if (options.default !== undefined) {
        return { value: options.default };
      }
      if (options.developmentDefault !== undefined) {
        if (lookup.production) {
          return { error: `${name} must be set in production` };
        }
        return { value: options.developmentDefault };
      }
      if (options.optional === true) {
        return { value: undefined };
      }
      return { error: `${name} must be set` };
    },
  };
  if (options.expose !== undefined) {
    Object.defineProperty(spec, "expose", { enumerable: true, value: options.expose });
  }
  return Object.freeze(spec);
}
