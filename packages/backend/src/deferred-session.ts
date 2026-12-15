import { defineDeferred, resolvePreviousSecrets, resolveSecret, type SecretSpec } from "./env.ts";
import { defineRequirement, type Requirement } from "./endpoints/endpoint.ts";
import { v } from "@kamski-js/validation";
import { resolveSessionCookieOptions } from "./session-cookies.ts";
import type { SessionStore } from "./session-store.ts";
import {
  createSessionManager,
  CSRF_TOKEN_HEADER,
  type SessionContext,
  type SessionManager,
  type SessionManagerOptions,
} from "./session.ts";

const CSRF_FAILED_SCHEMA = v.object({ error: v.literal("csrf_failed") }),
  UNAUTHORIZED_SCHEMA = v.object({ error: v.literal("unauthorized") });

export interface DeferredSessionManager<T> {
  bind(env: unknown): void;
  sessions: SessionManager<T>;
}

export type DeferredSessionManagerOptions<T> = Omit<
  SessionManagerOptions<T>,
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
): DeferredSessionStore<T> {
  const deferred = defineDeferred(init);
  const store: SessionStore<T> = {
    delete: async (id: string): Promise<void> => {
      await deferred.get().delete(id);
    },
    get: async (id: string) => {
      const entry = await deferred.get().get(id);
      return entry;
    },
    set: async (id, data, options): Promise<void> => {
      await deferred.get().set(id, data, options);
    },
    get updateIfPresent() {
      const bound = deferred.get();
      return bound.updateIfPresent === undefined
        ? undefined
        : async (
            id: string,
            data: T,
            options?: { ttlSeconds?: number | undefined },
          ): Promise<boolean> => {
            const updated = await bound.updateIfPresent?.(id, data, options);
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

export function defineDeferredSessionManager<T>(
  options: DeferredSessionManagerOptions<T>,
): DeferredSessionManager<T> {
  const { secret: secretSpec, store, ...managerOptions } = options,
    { cookieName, csrfCookieName } = resolveSessionCookieOptions(managerOptions);
  const deferred = defineDeferred<SessionManager<T>>((env) =>
    createSessionManager<T>({
      ...managerOptions,
      previousSecrets: resolvePreviousSecrets(secretSpec, env),
      secret: resolveSecret(secretSpec, env),
      store: typeof store === "function" ? store(env) : store,
    }),
  );
  const resolveManager = (): SessionManager<T> => deferred.get();
  const sessions: SessionManager<T> = {
    createSession: async (data) => {
      const result = await resolveManager().createSession(data);
      return result;
    },
    csrfRequirement: (sessionRequirement) =>
      Object.freeze({
        ...defineRequirement(
          "csrf",
          async (request, ctx, [session]) => {
            const requirement = resolveManager().csrfRequirement(sessionRequirement);
            const result = await requirement.resolve(request, ctx, [session]);
            return result;
          },
          {
            deps: [sessionRequirement],
            openapi: {
              description: "Requires the CSRF token header matching the session.",
              responses: {
                403: {
                  description: "CSRF verification failed",
                  schema: CSRF_FAILED_SCHEMA,
                },
              },
            },
          },
        ),
        kamskiCsrfCookieName: csrfCookieName,
        kamskiHeaderName: CSRF_TOKEN_HEADER,
        kamskiKind: "csrf" as const,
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
    readSession: async (request) => {
      const result = await resolveManager().readSession(request);
      return result;
    },
    requireSession: async (request, redirectTo) => {
      const result = await resolveManager().requireSession(request, redirectTo);
      return result;
    },
    rotateSession: async (request, data) => {
      const result = await resolveManager().rotateSession(request, data);
      return result;
    },
    sessionRequirement: (): Requirement<SessionContext<T>, unknown> =>
      Object.freeze({
        ...defineRequirement<SessionContext<T>, unknown>(
          "session",
          async (request, ctx) => {
            const requirement = resolveManager().sessionRequirement();
            const result = await requirement.resolve(request, ctx, []);
            return result;
          },
          {
            openapi: {
              description: "Requires a signed-in session.",
              responses: {
                401: {
                  description: "Unauthorized",
                  schema: UNAUTHORIZED_SCHEMA,
                },
              },
            },
          },
        ),
        kamskiCookieName: cookieName,
        kamskiKind: "session" as const,
      }),
    updateSession: async (id, data): Promise<void> => {
      await resolveManager().updateSession(id, data);
    },
  };
  return {
    bind: (env: unknown): void => {
      if (env !== undefined) {
        deferred.bind(env);
      }
    },
    sessions,
  };
}
