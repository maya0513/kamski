import {
  json,
  requirement,
  type Requirement,
  type RequirementResult,
} from "./endpoints/endpoint.ts";
import { queueResponseSetCookie } from "./endpoints/queued-cookies.ts";
import {
  createSessionCookies,
  createSigner,
  createVerifiedSessionId,
  DEFAULT_COOKIE_NAME,
  DEFAULT_CSRF_COOKIE_NAME,
  timingSafeEqual,
} from "./session-cookies.ts";
import { sessionEntryExpired, type SessionStore } from "./session-store.ts";
import {
  capRemainingMs,
  resolveSlidingExpiration,
  type SlidingExpirationOptions,
} from "./session-sliding.ts";

export interface Session<T> {
  id: string;
  data: T;
}

export interface SessionContext<T> extends Session<T> {
  destroy(): Promise<void>;
}

export interface SessionManagerOptions<T> {
  store: SessionStore<T>;
  secret: string;
  cookieName?: string;
  csrfCookieName?: string;
  ttlSeconds?: number;
  secure?: boolean;
  slidingExpiration?: boolean | SlidingExpirationOptions | undefined;
}

export interface SessionManager<T> {
  createSession(
    data: T,
  ): Promise<{ session: Session<T>; setCookie: string; csrfSetCookie: string }>;
  readSession(request: Request): Promise<Session<T> | null>;
  updateSession(id: string, data: T): Promise<void>;
  destroySession(request: Request): Promise<{ setCookie: string; csrfSetCookie: string }>;
  destroySessionById(id: string): Promise<{ setCookie: string; csrfSetCookie: string }>;
  issueCsrfToken(sessionId: string): Promise<string>;
  sessionRequirement(): Requirement<SessionContext<T>, unknown>;
  csrfRequirement(session: Requirement<SessionContext<T>, unknown>): Requirement<true, unknown>;
}

export function createSessionManager<T>(options: SessionManagerOptions<T>): SessionManager<T> {
  if (options.secret.length === 0) {
    throw new TypeError("session secret must not be empty");
  }
  const { store } = options,
    cookieName = options.cookieName ?? DEFAULT_COOKIE_NAME,
    csrfCookieName = options.csrfCookieName ?? DEFAULT_CSRF_COOKIE_NAME,
    secure = options.secure ?? false,
    sliding = resolveSlidingExpiration(options.slidingExpiration, options.ttlSeconds),
    maxLifetimeMs = sliding?.maxLifetimeMs,
    sign = createSigner(options.secret),
    renewedRequests = new WeakSet<Request>();
  const verifiedSessionId = createVerifiedSessionId(cookieName, sign);
  const issueCsrfToken = async (sessionId: string): Promise<string> => sign(`csrf:${sessionId}`);
  const cookies = createSessionCookies({
    cookieName,
    csrfCookieName,
    issueCsrfToken,
    secure,
    sign,
    ttlSeconds: options.ttlSeconds,
  });
  const readSession = async (request: Request): Promise<Session<T> | null> => {
    const id = await verifiedSessionId(request);
    if (id === null) {
      return null;
    }
    const entry = await store.get(id);
    if (entry === undefined || sessionEntryExpired(entry)) {
      return null;
    }
    const remainingMs = maxLifetimeMs === undefined ? undefined : capRemainingMs(id, maxLifetimeMs);
    if (remainingMs !== undefined && remainingMs <= 0) {
      await store.delete(id);
      return null;
    }
    if (
      sliding !== undefined &&
      entry.expiresAt !== undefined &&
      entry.expiresAt - Date.now() <= sliding.renewWithinMs &&
      !renewedRequests.has(request)
    ) {
      renewedRequests.add(request);
      const ttlSeconds =
        remainingMs === undefined
          ? sliding.ttlSeconds
          : Math.min(sliding.ttlSeconds, remainingMs / 1000);
      await store.set(id, entry.data, { ttlSeconds });
      const maxAge = Math.floor(ttlSeconds);
      queueResponseSetCookie(request, await cookies.sessionCookieFor(id, maxAge));
      queueResponseSetCookie(request, await cookies.csrfCookieFor(id, maxAge));
    }
    return { data: entry.data, id };
  };
  const destroySessionById = async (
    id: string,
  ): Promise<{ setCookie: string; csrfSetCookie: string }> => {
    await store.delete(id);
    return {
      csrfSetCookie: cookies.clearedCsrfCookie(),
      setCookie: cookies.clearedSessionCookie(),
    };
  };
  return {
    createSession: async (
      data: T,
    ): Promise<{ session: Session<T>; setCookie: string; csrfSetCookie: string }> => {
      const id =
        maxLifetimeMs === undefined ? crypto.randomUUID() : `${Date.now()}.${crypto.randomUUID()}`;
      await store.set(id, data, { ttlSeconds: options.ttlSeconds });
      return {
        csrfSetCookie: await cookies.csrfCookieFor(id),
        session: { data, id },
        setCookie: await cookies.sessionCookieFor(id),
      };
    },
    csrfRequirement: (
      sessionReq: Requirement<SessionContext<T>, unknown>,
    ): Requirement<true, unknown> =>
      requirement(
        "csrf",
        [sessionReq],
        async (request, _ctx, [session]): Promise<RequirementResult<true>> => {
          const token = request.headers.get("x-csrf-token"),
            expected = await issueCsrfToken(session.id);
          if (token === null || !timingSafeEqual(token, expected)) {
            return { ok: false, response: json(403, { error: "csrf_failed" }) };
          }
          return { ok: true, value: true };
        },
      ),
    destroySession: async (
      request: Request,
    ): Promise<{ setCookie: string; csrfSetCookie: string }> => {
      const id = await verifiedSessionId(request);
      if (id !== null) {
        return destroySessionById(id);
      }
      return {
        csrfSetCookie: cookies.clearedCsrfCookie(),
        setCookie: cookies.clearedSessionCookie(),
      };
    },
    destroySessionById,
    issueCsrfToken,
    readSession,
    sessionRequirement: (): Requirement<SessionContext<T>, unknown> =>
      requirement<SessionContext<T>, unknown>("session", async (request) => {
        const session = await readSession(request);
        if (session === null) {
          return { ok: false, response: json(401, { error: "unauthorized" }) };
        }
        let destroyed = false;
        const destroy = async (): Promise<void> => {
          if (destroyed) {
            return;
          }
          destroyed = true;
          const { csrfSetCookie, setCookie } = await destroySessionById(session.id);
          queueResponseSetCookie(request, setCookie);
          queueResponseSetCookie(request, csrfSetCookie);
        };
        return { ok: true, value: { data: session.data, destroy, id: session.id } };
      }),
    updateSession: async (id: string, data: T): Promise<void> => {
      if (sliding?.maxLifetimeMs === undefined) {
        await store.set(id, data, { ttlSeconds: options.ttlSeconds });
        return;
      }
      const remainingMs = capRemainingMs(id, sliding.maxLifetimeMs);
      if (remainingMs <= 0) {
        await store.delete(id);
        return;
      }
      await store.set(id, data, {
        ttlSeconds: Math.min(sliding.ttlSeconds, remainingMs / 1000),
      });
    },
  };
}
