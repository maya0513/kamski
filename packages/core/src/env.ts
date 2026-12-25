const encoder = new TextEncoder();

export interface SecretSpec {
  developmentDefault: string;
  name: string;
  previousName?: string;
}

export interface EnvLookup {
  production: boolean;
  value: string | undefined;
}

export interface Deferred<T> {
  bind(env: unknown): void;
  get(): T;
}

export function byteLength(value: string): number {
  return encoder.encode(value).length;
}

export function defineSecret(spec: SecretSpec): SecretSpec {
  if (typeof spec.name !== "string") {
    throw new TypeError("secret name must be a non-empty string");
  }
  if (spec.name.length === 0) {
    throw new Error("secret name must be a non-empty string");
  }
  if (typeof spec.developmentDefault !== "string") {
    throw new TypeError(`${spec.name} development default must be at least 32 bytes`);
  }
  if (byteLength(spec.developmentDefault) < 32) {
    throw new Error(`${spec.name} development default must be at least 32 bytes`);
  }
  if (spec.previousName !== undefined) {
    if (typeof spec.previousName !== "string") {
      throw new TypeError("previous secret name must be a non-empty string");
    }
    if (spec.previousName.length === 0) {
      throw new Error("previous secret name must be a non-empty string");
    }
    if (spec.previousName === spec.name) {
      throw new Error("previous secret name must differ from the secret name");
    }
  }
  return Object.freeze({ ...spec });
}

function processEnv(): Record<string, string | undefined> | undefined {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
}

function envValue(env: unknown, name: string): string | undefined {
  if (typeof env !== "object" || env === null) {
    return undefined;
  }
  const value: unknown = Reflect.get(env, name);
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function lookupEnv(name: string, env: unknown): EnvLookup {
  if (env !== undefined) {
    return { production: true, value: envValue(env, name) };
  }
  const source = processEnv();
  return { production: source?.NODE_ENV === "production", value: envValue(source, name) };
}

export function resolveSecret(spec: SecretSpec, env: unknown): string {
  const { production, value } = lookupEnv(spec.name, env);
  if (value === undefined && production) {
    throw new Error(`${spec.name} must be set in production`);
  }
  const secret = value ?? spec.developmentDefault;
  if (byteLength(secret) < 32) {
    throw new Error(`${spec.name} must be at least 32 bytes`);
  }
  return secret;
}

export function resolvePreviousSecrets(spec: SecretSpec, env: unknown): string[] {
  if (spec.previousName === undefined) {
    return [];
  }
  const { value } = lookupEnv(spec.previousName, env);
  if (value === undefined) {
    return [];
  }
  if (byteLength(value) < 32) {
    throw new Error(`${spec.previousName} must be at least 32 bytes`);
  }
  return [value];
}

export function defineDeferred<T>(init: (env: unknown) => T): Deferred<T> {
  let state: { env: unknown; value: T } | null = null;
  const initialize = (env?: unknown): T => {
    state ??= { env, value: init(env) };
    return state.value;
  };
  return {
    bind: (env: unknown): void => {
      if (env === undefined) {
        return;
      }
      if (state !== null && !Object.is(state.env, env)) {
        throw new Error(
          state.env === undefined
            ? "defineDeferred bind(env) arrived after get() had already initialized the value without an environment, so the bound environment would be ignored and its secrets and bindings would silently fall back to development defaults; call bind(env) before the first get(), for example from bindEnv, and do not read the deferred value during module initialization"
            : "defineDeferred bind(env) received a different environment object than the one the value was initialized with, so the new environment would be ignored and its secrets and bindings would silently not take effect; pass the same env object to every bind call for one deferred value",
        );
      }
      initialize(env);
    },
    get: (): T => initialize(),
  };
}
