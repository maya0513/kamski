import { defineDeferred, type Deferred, type EnvSource } from "./env.ts";
import { SPEC_BRAND, type EnvVarSpec } from "./env-spec.ts";

export { envVar } from "./env-var.ts";
export type {
  EnvVarKind,
  EnvVarOptions,
  EnvVarSpec,
  NumberEnvVarOptions,
  StringEnvVarOptions,
} from "./env-spec.ts";

export type EnvShape = Record<string, EnvVarSpec<unknown>>;

export interface EnvDeclaration<Shape extends EnvShape = EnvShape> {
  readonly shape: Shape;
}

export type ResolvedEnv<Shape extends EnvShape> = {
  readonly [Key in keyof Shape]: Shape[Key] extends EnvVarSpec<infer Value> ? Value : never;
};

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export function defineEnv<Shape extends EnvShape>(shape: Shape): EnvDeclaration<Shape> {
  const entries = Object.entries(shape);
  if (entries.length === 0) {
    throw new Error("defineEnv must declare at least one declared variable");
  }
  for (const [name, spec] of entries) {
    if (!ENV_NAME.test(name)) {
      throw new Error(
        `env var name must be an environment variable name such as "APP_ENV": ${name}`,
      );
    }
    const specCandidate: unknown = spec;
    if (
      typeof specCandidate !== "object" ||
      specCandidate === null ||
      Reflect.get(specCandidate, SPEC_BRAND) !== true
    ) {
      throw new TypeError(`env var ${name} must be declared with envVar.*`);
    }
    if (spec.secretName !== undefined && spec.secretName !== name) {
      throw new Error(
        `env var ${name} must declare the secret under its own name: ${spec.secretName}`,
      );
    }
  }
  return Object.freeze({ shape: Object.freeze({ ...shape }) });
}

export function resolveEnv<Shape extends EnvShape>(
  declaration: EnvDeclaration<Shape>,
  env: EnvSource,
): ResolvedEnv<Shape> {
  const resolved: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const [name, spec] of Object.entries(declaration.shape)) {
    const result = spec.parse(name, env);
    if (result.error === undefined) {
      Object.defineProperty(resolved, name, {
        configurable: true,
        enumerable: true,
        value: result.value,
        writable: true,
      });
    } else {
      errors.push(result.error);
    }
  }
  if (errors.length > 0) {
    throw new Error(
      `environment declaration is not satisfied:\n${errors.map((error) => `- ${error}`).join("\n")}`,
    );
  }
  return Object.freeze(resolved) as ResolvedEnv<Shape>;
}

export function defineDeferredEnv<Shape extends EnvShape>(
  declaration: EnvDeclaration<Shape>,
): Deferred<ResolvedEnv<Shape>> {
  return defineDeferred((env) => resolveEnv(declaration, env));
}
