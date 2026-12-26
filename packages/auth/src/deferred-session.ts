import { assertResolvedStoreScope, declaredStoreScope } from "@kamski-js/core/internal";
import type { StoreScope } from "@kamski-js/core";
import {
  defineDeferred,
  resolvePreviousSecrets,
  resolveSecret,
  type SecretSpec,
  type Requirement,
} from "@kamski-js/backend";

import { resolveSessionCookieOptions } from "./session-cookies.ts";
import { wrapCsrfRequirement, wrapSessionRequirement } from "./session-requirements.ts";
import type { SessionStore } from "@kamski-js/stores";
import {
  createSessionManager,
  type SessionManagerOptions,
  type SessionVersionOptions,
  type SessionContext,
  type SessionManager,
} from "./session.ts";

export interface DeferredSessionManager<T, Ctx = unknown, Versioned extends boolean = false> {
  bind(env: unknown): void;
  sessions: SessionManager<T, Ctx, Versioned>;
}

export type DeferredSessionManagerOptions<T, Ctx = unknown> = Omit<
  SessionManagerOptions<T, Ctx>,
  "previousSecrets" | "secret" | "store"
> & {
  secret: SecretSpec;
  store: SessionStore<T> | ((env: unknown) => SessionStore<T>);
};

export interface DeferredSessionStore<T> {
  bind(env: unknown): void;
  store: SessionStore<T>;
}

export function defineDeferredSessionStore<T>(
  init: (env: unknown) => SessionStore<T>,
  options: { scope: StoreScope },
): DeferredSessionStore<T> {
  const scope = declaredStoreScope(options, "defineDeferredSessionStore");
  const deferred = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredSessionStore", scope, resolved);
    return resolved;
  });
  const store: SessionStore<T> = {
    scope,
    delete: async (id: string): Promise<void> => {
      await deferred.get().delete(id);
    },
    get: async (id: string) => {
      const entry = await deferred.get().get(id);
      return entry;
    },
    set: async (id, data, setOptions): Promise<void> => {
      await deferred.get().set(id, data, setOptions);
    },
    get updateIfPresent() {
      const bound = deferred.get();
      return bound.updateIfPresent === undefined
        ? undefined
        : async (
            id: string,
            data: T,
            setOptions?: { ttlSeconds?: number | undefined },
          ): Promise<boolean> => {
            const updated = await bound.updateIfPresent?.(id, data, setOptions);
            return updated ?? false;
          };
    },
  };
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store,
  };
}

export function defineDeferredSessionManager<T, Ctx>(
  options: DeferredSessionManagerOptions<T, Ctx> & {
    version: SessionVersionOptions<T, Ctx>;
  },
): DeferredSessionManager<T, Ctx, true>;
export function defineDeferredSessionManager<T, Ctx = unknown>(
  options: DeferredSessionManagerOptions<T, Ctx> & { version?: undefined },
): DeferredSessionManager<T, Ctx>;
export function defineDeferredSessionManager<T, Ctx = unknown>(
  options: DeferredSessionManagerOptions<T, Ctx>,
): DeferredSessionManager<T, Ctx, boolean> {
  const { secret: secretSpec, store, ...managerOptions } = options,
    { cookieName, csrfCookieName } = resolveSessionCookieOptions(managerOptions);
  const deferred = defineDeferred<SessionManager<T, Ctx, boolean>>((env) => {
    const { version, ...rest } = managerOptions,
      shared = {
        ...rest,
        previousSecrets: resolvePreviousSecrets(secretSpec, env),
        secret: resolveSecret(secretSpec, env),
        store: typeof store === "function" ? store(env) : store,
      };
    return version === undefined
      ? createSessionManager<T, Ctx>(shared)
      : createSessionManager<T, Ctx>({ ...shared, version });
  });
  const resolveManager = (): SessionManager<T, Ctx, boolean> => deferred.get();
  const sessions: SessionManager<T, Ctx, boolean> = {
    createSession: async (data) => {
      const result = await resolveManager().createSession(data);
      return result;
    },
    csrfRequirement: (sessionRequirement) =>
      wrapCsrfRequirement(sessionRequirement, csrfCookieName, async (request, ctx, session) => {
        const requirement = resolveManager().csrfRequirement(sessionRequirement);
        const result = await requirement.resolve(request, ctx, [session]);
        return result;
      }),
    destroySession: async (request) => {
      const result = await resolveManager().destroySession(request);
      return result;
    },
    destroySessionById: async (id) => {
      const result = await resolveManager().destroySessionById(id);
      return result;
    },
    issueCsrfToken: async (sessionId) => {
      const result = await resolveManager().issueCsrfToken(sessionId);
      return result;
    },
    readSession: async (request: Request, ctx?: Readonly<Ctx>) => {
      const result =
        ctx === undefined
          ? await resolveManager().readSession(request)
          : await resolveManager().readSession(request, ctx);
      return result;
    },
    requireSession: async (request, ...args) => {
      const result =
        args.length === 1
          ? await resolveManager().requireSession(request, args[0])
          : await resolveManager().requireSession(request, args[0], args[1]);
      return result;
    },
    rotateSession: async (request, data) => {
      const result = await resolveManager().rotateSession(request, data);
      return result;
    },
    sessionRequirement: (): Requirement<SessionContext<T>, Ctx> =>
      wrapSessionRequirement(cookieName, async (request, ctx) => {
        const requirement = resolveManager().sessionRequirement();
        const result = await requirement.resolve(request, ctx, []);
        return result;
      }),
    updateSession: async (id, data): Promise<void> => {
      await resolveManager().updateSession(id, data);
    },
  };
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    sessions,
  };
}
