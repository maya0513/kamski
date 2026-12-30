import type { Requirement, RequirementResult } from "@kamski-js/backend";
import {
  defineDeferred,
  resolvePreviousSecrets,
  resolveSecret,
  type SecretSpec,
  type StoreScope,
} from "@kamski-js/core";
import { assertResolvedStoreScope } from "@kamski-js/core/internal";
import { assertSessionStore, type SessionSetOptions, type SessionStore } from "@kamski-js/stores";
import { resolveCookieNames } from "./session-cookies.ts";
import {
  buildCsrfRequirement,
  buildSessionRequirement,
  markSessionRequirement,
  type SessionContext,
} from "./session-requirements.ts";
import {
  createSessionManager,
  type SessionGuard,
  type SessionManager,
  type SessionManagerOptions,
} from "./session.ts";
import type { SessionVersionOptions } from "./session-version.ts";

export interface DeferredSessionStore<Data, Env = unknown> {
  bind(env: Env, options?: { production?: boolean }): void;
  store: SessionStore<Data>;
}

export function defineDeferredSessionStore<Data, Env = unknown>(
  init: (env: Env | undefined) => SessionStore<Data>,
  options: { scope: StoreScope },
): DeferredSessionStore<Data, Env> {
  const deferred = defineDeferred<SessionStore<Data>, Env>((env) => {
    const store = assertSessionStore<Data>(init(env), "deferred session store");
    assertResolvedStoreScope("deferred session store", options.scope, store);
    return store;
  });
  const store: SessionStore<Data> = {
    delete: async (id: string): Promise<void> => deferred.get().delete(id),
    get: async (id: string) => deferred.get().get(id),
    scope: options.scope,
    set: async (id, data, setOptions): Promise<void> => deferred.get().set(id, data, setOptions),
    get updateIfPresent() {
      return deferred.get().updateIfPresent === undefined
        ? undefined
        : async (id: string, data: Data, setOptions?: SessionSetOptions): Promise<boolean> => {
            const bound = deferred.get();
            return bound.updateIfPresent === undefined
              ? false
              : bound.updateIfPresent(id, data, setOptions);
          };
    },
  };
  return {
    bind: (env: Env, bindOptions?: { production?: boolean }): void => {
      deferred.bind(env, bindOptions);
    },
    store,
  };
}

export type DeferredSessionManagerOptions<Data, Ctx = unknown, Env = unknown> = Omit<
  SessionManagerOptions<Data, Ctx>,
  "previousSecrets" | "secret" | "store"
> & {
  secret: SecretSpec;
  store: SessionStore<Data> | ((env: Env | undefined) => SessionStore<Data>);
};

export interface DeferredSessionManager<Data, Ctx = unknown, Versioned extends boolean = false> {
  bind(env: unknown, options?: { production?: boolean }): void;
  sessions: SessionManager<Data, Ctx, Versioned>;
}

export function defineDeferredSessionManager<Data, Ctx = unknown, Env = unknown>(
  options: DeferredSessionManagerOptions<Data, Ctx, Env> & {
    version: SessionVersionOptions<Data, Ctx>;
  },
): DeferredSessionManager<Data, Ctx, true>;
export function defineDeferredSessionManager<Data, Ctx = unknown, Env = unknown>(
  options: DeferredSessionManagerOptions<Data, Ctx, Env> & { version?: undefined },
): DeferredSessionManager<Data, Ctx>;
export function defineDeferredSessionManager<Data, Ctx = unknown, Env = unknown>(
  options: DeferredSessionManagerOptions<Data, Ctx, Env>,
): DeferredSessionManager<Data, Ctx, boolean> {
  const names = resolveCookieNames(options),
    owner = Symbol("deferred session manager"),
    deferred = defineDeferred<SessionManager<Data, Ctx, boolean>, Env>((env, resolveOptions) =>
      createSessionManager<Data, Ctx>({
        ...options,
        previousSecrets: resolvePreviousSecrets(options.secret, env, resolveOptions),
        secret: resolveSecret(options.secret, env, resolveOptions),
        store: typeof options.store === "function" ? options.store(env) : options.store,
      } as never),
    ),
    get = (): SessionManager<Data, Ctx, boolean> => deferred.get();
  let sessionReq: Requirement<SessionContext<Data>, Ctx> | null = null;
  let csrfReq: Requirement<true, Ctx> | null = null;
  const sessionRequirement = (): Requirement<SessionContext<Data>, Ctx> => {
    if (sessionReq === null) {
      sessionReq = buildSessionRequirement<Data, Ctx>(
        names.sessionCookieName,
        async (request, ctx): Promise<RequirementResult<SessionContext<Data>>> =>
          get().sessionRequirement().resolve(request, ctx, []),
      );
      markSessionRequirement(sessionReq, owner);
    }
    return sessionReq;
  };
  const sessions: SessionManager<Data, Ctx, boolean> = {
    createSession: async (data) => get().createSession(data),
    csrfRequirement: (requirement) => {
      if (requirement !== sessionRequirement()) {
        throw new Error(
          "csrf requirement session dependency instance mismatch: it is bound to a different session manager instance than the session requirement it must accompany",
        );
      }
      csrfReq ??= buildCsrfRequirement<Data, Ctx>(
        requirement,
        names.csrfCookieName,
        async (request, ctx, resolved): Promise<RequirementResult<true>> => {
          const bound = get();
          return bound.csrfRequirement(bound.sessionRequirement()).resolve(request, ctx, resolved);
        },
      );
      return csrfReq;
    },
    destroyPresentedSession: async (request) => get().destroyPresentedSession(request),
    destroySession: async (request) => get().destroySession(request),
    destroySessionById: async (id) => get().destroySessionById(id),
    issueCsrfToken: async (sessionId) => get().issueCsrfToken(sessionId),
    readSession: (async (request: Request, ctx?: Ctx) =>
      (get().readSession as (request: Request, ctx?: Ctx) => Promise<unknown>)(
        request,
        ctx,
      )) as SessionManager<Data, Ctx, boolean>["readSession"],
    requireSession: async (request: Request, ...args: unknown[]): Promise<SessionGuard<Data>> =>
      (
        get().requireSession as (
          request: Request,
          ...args: unknown[]
        ) => Promise<SessionGuard<Data>>
      )(request, ...args),
    rotateSession: async (request, data) => get().rotateSession(request, data),
    sessionRequirement,
    updateSession: async (id, data) => get().updateSession(id, data),
  };
  return {
    bind: (env: unknown, bindOptions?: { production?: boolean }): void => {
      deferred.bind(env as Env, bindOptions);
    },
    sessions,
  };
}
