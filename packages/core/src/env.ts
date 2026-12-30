export interface SecretSpec {
  readonly developmentDefault: string;
  readonly name: string;
  readonly previousName?: string;
}

export interface EnvLookup {
  production: boolean;
  value: string | undefined;
}

export type EnvSource = unknown;

export interface EnvResolveOptions {
  production?: boolean;
}

export function lookupEnv(name: string, env: EnvSource, options?: EnvResolveOptions): EnvLookup {
  const value: unknown =
    env === undefined || env === null || typeof env !== "object"
      ? undefined
      : Reflect.get(env, name);
  return {
    production: options?.production ?? env !== undefined,
    value: typeof value === "string" && value !== "" ? value : undefined,
  };
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function defineSecret(options: {
  developmentDefault: string;
  name: string;
  previousName?: string;
}): SecretSpec {
  if (typeof options.name !== "string") {
    throw new TypeError("secret name must be a non-empty string");
  }
  if (options.name === "") {
    throw new Error("secret name must be a non-empty string");
  }
  if (typeof options.developmentDefault !== "string") {
    throw new TypeError(`${options.name} development default must be at least 32 bytes`);
  }
  if (byteLength(options.developmentDefault) < 32) {
    throw new Error(`${options.name} development default must be at least 32 bytes`);
  }
  if (options.previousName !== undefined) {
    if (typeof options.previousName !== "string") {
      throw new TypeError("previous secret name must be a non-empty string");
    }
    if (options.previousName === "") {
      throw new Error("previous secret name must be a non-empty string");
    }
    if (options.previousName === options.name) {
      throw new Error("previous secret name must differ from the secret name");
    }
  }
  return Object.freeze({
    developmentDefault: options.developmentDefault,
    name: options.name,
    ...(options.previousName === undefined ? {} : { previousName: options.previousName }),
  });
}

export function resolveSecret(
  spec: SecretSpec,
  env: EnvSource,
  options?: EnvResolveOptions,
): string {
  const lookup = lookupEnv(spec.name, env, options);
  if (lookup.value === undefined) {
    if (lookup.production) {
      throw new Error(`${spec.name} must be set in production`);
    }
    if (byteLength(spec.developmentDefault) < 32) {
      throw new Error(`${spec.name} must be at least 32 bytes`);
    }
    return spec.developmentDefault;
  }
  if (byteLength(lookup.value) < 32) {
    throw new Error(`${spec.name} must be at least 32 bytes`);
  }
  return lookup.value;
}

export function resolvePreviousSecrets(
  spec: SecretSpec,
  env: EnvSource,
  options?: EnvResolveOptions,
): string[] {
  if (spec.previousName === undefined) {
    return [];
  }
  const lookup = lookupEnv(spec.previousName, env, options);
  if (lookup.value === undefined) {
    return [];
  }
  if (byteLength(lookup.value) < 32) {
    throw new Error(`${spec.previousName} must be at least 32 bytes`);
  }
  return [lookup.value];
}

function sameEnvValues(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
    return false;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.hasOwn(right, key) && Object.is(Reflect.get(left, key), Reflect.get(right, key)),
    )
  );
}

export interface BindableDeferred<Env = unknown> {
  bind(env: Env, options?: EnvResolveOptions): void;
}

export interface Deferred<Value, Env = unknown> extends BindableDeferred<Env> {
  get(): Value;
}

export function defineDeferred<Value, Env = unknown>(
  init: (env: Env | undefined, options: EnvResolveOptions) => Value,
): Deferred<Value, Env> {
  type State =
    | { boundEnv: Env | undefined; kind: "ready"; production: boolean; value: Value }
    | { kind: "empty" };
  let state: State = { kind: "empty" };
  const initialize = (env?: Env, options?: EnvResolveOptions): Value => {
    const production = options?.production ?? env !== undefined;
    const value = init(env, { production });
    state = { boundEnv: env, kind: "ready", production, value };
    return value;
  };
  return {
    bind(env: Env, options?: EnvResolveOptions): void {
      if (env === undefined) {
        return;
      }
      const production = options?.production ?? true;
      if (state.kind === "empty") {
        initialize(env, { production });
        return;
      }
      if (state.production && production && !sameEnvValues(state.boundEnv, env)) {
        throw new Error(
          "bind(env) received a different environment object than the one the value was initialized with: pass the same env object to every bind call",
        );
      }
      if (state.production && !production) {
        return;
      }
      if (state.production !== production || !sameEnvValues(state.boundEnv, env)) {
        initialize(env, { production });
      }
    },
    get(): Value {
      return state.kind === "ready" ? state.value : initialize();
    },
  };
}

export function bindDeferred<Env>(
  env: Env,
  deferred: readonly BindableDeferred<Env>[],
  options?: EnvResolveOptions,
): void {
  if (!Array.isArray(deferred)) {
    throw new TypeError(
      "bindDeferred(env, deferred) takes an array enumerating every deferred value to bind",
    );
  }
  if (deferred.length === 0) {
    throw new Error("bindDeferred(env, []) binds nothing: enumerate every deferred value to bind");
  }
  const seen = new Set<unknown>();
  for (const [index, entry] of deferred.entries()) {
    const candidate: unknown = entry;
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      typeof Reflect.get(candidate, "bind") !== "function"
    ) {
      throw new TypeError(`bindDeferred entry at index ${index} has no bind(env) method`);
    }
    if (seen.has(entry)) {
      throw new Error(`bindDeferred entry at index ${index} is enumerated twice`);
    }
    seen.add(entry);
  }
  for (const [index, entry] of deferred.entries()) {
    try {
      entry.bind(env, options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `bindDeferred failed binding the deferred value at index ${index}: ${message}`,
        { cause: error },
      );
    }
  }
}
