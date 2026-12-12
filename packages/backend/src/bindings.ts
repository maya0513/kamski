import type { SessionStore, SessionStoreEntry, SessionStoreSetOptions } from "./session-store.ts";

export type WorkerBindingKind = "d1" | "kv";

function bindingConfigKey(kind: WorkerBindingKind): string {
  return kind === "d1" ? "d1Bindings" : "kvBindings";
}

export function requireWorkerBinding<T>(env: unknown, name: string, kind: WorkerBindingKind): T {
  const value =
    typeof env === "object" && env !== null && Object.hasOwn(env, name)
      ? (env as Record<string, unknown>)[name]
      : undefined;
  if (value === undefined) {
    throw new Error(
      `the ${name} ${kind} binding is missing from the worker env: declare cloudflare.${bindingConfigKey(kind)} in kamski.config.ts`,
    );
  }
  return value as T;
}

export interface DeferredSessionStore<T> {
  store: SessionStore<T>;
  bind(env: unknown): void;
}

export interface DeferredSessionStoreOptions<T, B> {
  binding: string;
  kind: WorkerBindingKind;
  create(binding: B): SessionStore<T>;
}

export function createDeferredSessionStore<T, B>(
  options: DeferredSessionStoreOptions<T, B>,
): DeferredSessionStore<T> {
  let bound: SessionStore<T> | null = null;
  const requireBound = (): SessionStore<T> => {
    if (bound === null) {
      throw new Error(
        `the ${options.binding} ${options.kind} binding is not bound: declare cloudflare.${bindingConfigKey(options.kind)} in kamski.config.ts and let createCtx receive the worker env`,
      );
    }
    return bound;
  };
  return {
    bind: (env: unknown): void => {
      if (bound !== null) {
        return;
      }
      bound = options.create(requireWorkerBinding<B>(env, options.binding, options.kind));
    },
    store: {
      delete: async (id: string): Promise<void> => requireBound().delete(id),
      get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => requireBound().get(id),
      set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> =>
        requireBound().set(id, data, setOptions),
      get updateIfPresent():
        | ((id: string, data: T, setOptions?: SessionStoreSetOptions) => Promise<boolean>)
        | undefined {
        const update = bound?.updateIfPresent;
        return update === undefined
          ? undefined
          : async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<boolean> =>
              update(id, data, setOptions);
      },
    },
  };
}
