import { defineDeferred, type Deferred, type EnvResolveOptions, type EnvSource } from "./env.ts";
import { SPEC_BRAND, type EnvVarSpec } from "./env-spec.ts";

export { envVar } from "./env-var.ts";
export type {
  EnvVarKind,
  EnvVarOptions,
  EnvVarSpec,
  NumberEnvVarOptions,
  StringEnvVarOptions,
} from "./env-spec.ts";

export type EnvShape = Record<string, EnvVarSpec<unknown, "client" | undefined>>;

export interface EnvDeclaration<Shape extends EnvShape = EnvShape> {
  readonly shape: Shape;
}

export type ResolvedEnv<Shape extends EnvShape> = {
  readonly [Key in keyof Shape]: Shape[Key] extends EnvVarSpec<infer Value, infer _Expose>
    ? Value
    : never;
};

export type ClientEnv<Shape extends EnvShape> = {
  readonly [
    Key in keyof Shape as Shape[Key] extends EnvVarSpec<unknown, "client"> ? Key : never
  ]: Shape[Key] extends EnvVarSpec<infer Value, infer _Expose> ? Value : never;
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
    const expose: unknown = Reflect.get(spec, "expose");
    if (expose !== undefined && expose !== "client") {
      throw new Error(`env var ${name} expose must be "client" when declared`);
    }
    if (spec.kind === "secret" && expose !== undefined) {
      throw new Error(`env var ${name} is a secret and cannot declare expose`);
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
  options?: EnvResolveOptions,
): ResolvedEnv<Shape> {
  const resolved: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const [name, spec] of Object.entries(declaration.shape)) {
    const result = spec.parse(name, env, options);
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
  return defineDeferred((env, options) => resolveEnv(declaration, env, options));
}

export function exposedEnvKeys<Shape extends EnvShape>(
  declaration: EnvDeclaration<Shape>,
): string[] {
  return Object.entries(declaration.shape)
    .filter(([_name, spec]) => spec.expose === "client")
    .map(([name]) => name);
}

export function clientEnvValues<Shape extends EnvShape>(
  declaration: EnvDeclaration<Shape>,
  resolved: ResolvedEnv<Shape>,
): ClientEnv<Shape> {
  const values: Record<string, unknown> = {};
  for (const name of exposedEnvKeys(declaration)) {
    Object.defineProperty(values, name, {
      configurable: true,
      enumerable: true,
      value: Reflect.get(resolved, name),
      writable: true,
    });
  }
  return Object.freeze(values) as ClientEnv<Shape>;
}
