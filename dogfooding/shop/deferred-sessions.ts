import {
  createSessionManager,
  CSRF_TOKEN_HEADER,
  requirement,
  resolveSessionCookieOptions,
  v,
  type Requirement,
  type SessionContext,
  type SessionManager,
  type SessionManagerOptions,
} from "@kamski-js/backend";
import { resolvePreviousSecrets, resolveSecret, type SecretSpec } from "./env-secrets.ts";

export interface DeferredSessions<T> {
  bind(env: unknown): void;
  sessions: SessionManager<T>;
}

export type DeferredSessionOptions<T> = Omit<SessionManagerOptions<T>, "secret"> & {
  secretSpec: SecretSpec;
};

export function createDeferredSessions<T>(options: DeferredSessionOptions<T>): DeferredSessions<T> {
  const { secretSpec, ...managerOptions } = options,
    cookieName = resolveSessionCookieOptions(managerOptions).cookieName;
  let manager: SessionManager<T> | null = null;
  const createManager = (env: unknown): SessionManager<T> =>
    createSessionManager<T>({
      ...managerOptions,
      previousSecrets: resolvePreviousSecrets(secretSpec, env),
      secret: resolveSecret(secretSpec, env),
    });
  const resolveManager = (): SessionManager<T> => {
    if (manager === null) {
      manager = createManager(undefined);
    }
    return manager;
  };
  const bind = (env: unknown): void => {
    if (env === undefined || manager !== null) {
      return;
    }
    manager = createManager(env);
  };
  const sessions: SessionManager<T> = {
    createSession: async (data) => resolveManager().createSession(data),
    csrfRequirement: (sessionRequirement) =>
      Object.freeze({
        ...requirement(
          "csrf",
          async (request, ctx, [session]) =>
            resolveManager().csrfRequirement(sessionRequirement).resolve(request, ctx, [session]),
          {
            deps: [sessionRequirement],
            openapi: {
              description: "Requires the CSRF token header matching the session.",
              responses: {
                403: {
                  description: "CSRF verification failed",
                  schema: v.object({ error: v.literal("csrf_failed") }),
                },
              },
            },
          },
        ),
        kamskiHeaderName: CSRF_TOKEN_HEADER,
        kamskiKind: "csrf" as const,
      }),
    destroySession: async (request) => resolveManager().destroySession(request),
    destroySessionById: async (id) => resolveManager().destroySessionById(id),
    issueCsrfToken: async (sessionId) => resolveManager().issueCsrfToken(sessionId),
    readSession: async (request) => resolveManager().readSession(request),
    rotateSession: async (request, data) => resolveManager().rotateSession(request, data),
    sessionRequirement: (): Requirement<SessionContext<T>, unknown> =>
      Object.freeze({
        ...requirement<SessionContext<T>, unknown>(
          "session",
          async (request, ctx) =>
            resolveManager().sessionRequirement().resolve(request, ctx, []),
          {
            openapi: {
              description: "Requires a signed-in session.",
              responses: {
                401: {
                  description: "Unauthorized",
                  schema: v.object({ error: v.literal("unauthorized") }),
                },
              },
            },
          },
        ),
        kamskiCookieName: cookieName,
        kamskiKind: "session" as const,
      }),
    updateSession: async (id, data) => resolveManager().updateSession(id, data),
  };
  return { bind, sessions };
}
