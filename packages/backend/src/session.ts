import { v } from "./validation/composite.ts";
import {
  json,
  requirement,
  type Requirement,
  type RequirementResult,
} from "./endpoints/endpoint.ts";
import { queueResponseSetCookie } from "./endpoints/queued-cookies.ts";
import {
  createCsrfVerifier,
  createSessionCookies,
  createSessionSigners,
  createVerifiedSessionId,
  resolveSessionCookieOptions,
  type SessionSameSite,
} from "./session-cookies.ts";
import { sessionEntryExpired, type SessionStore } from "./session-store.ts";
import { assertSessionVersion, createUpdateExisting, revalidateData } from "./session-version.ts";
import {
  capRemainingMs,
  resolveSlidingExpiration,
  type SlidingExpirationOptions,
} from "./session-sliding.ts";

export const CSRF_TOKEN_HEADER = "x-csrf-token";

const CSRF_FAILED_SCHEMA = v.object({ error: v.literal("csrf_failed") }),
  UNAUTHORIZED_SCHEMA = v.object({ error: v.literal("unauthorized") });

export interface Session<T> {
  id: string;
  data: T;
}

export interface SessionContext<T> extends Session<T> {
  destroy(): Promise<void>;
}

export interface SessionVersionOptions<T> {
  of(data: T): number;
  current(data: T): Promise<number>;
  refresh(data: T): Promise<T | null>;
}

export interface SessionManagerOptions<T> {
  store: SessionStore<T>;
  secret: string;
  previousSecrets?: readonly string[];
  cookieName?: string;
  csrfCookieName?: string;
  ttlSeconds?: number;
  secure?: boolean;
  sameSite?: SessionSameSite;
  hostPrefix?: boolean;
  slidingExpiration?: boolean | SlidingExpirationOptions | undefined;
  version?: SessionVersionOptions<T> | undefined;
}

export interface SessionManager<T> {
  createSession(
    data: T,
  ): Promise<{ session: Session<T>; setCookie: string; csrfSetCookie: string }>;
  readSession(request: Request): Promise<Session<T> | null>;
  updateSession(id: string, data: T): Promise<void>;
  rotateSession(
    request: Request,
    data: T,
  ): Promise<{ session: Session<T>; setCookie: string; csrfSetCookie: string }>;
  destroySession(request: Request): Promise<{ setCookie: string; csrfSetCookie: string }>;
  destroySessionById(id: string): Promise<{ setCookie: string; csrfSetCookie: string }>;
  issueCsrfToken(sessionId: string): Promise<string>;
  sessionRequirement(): Requirement<SessionContext<T>, unknown>;
  csrfRequirement(session: Requirement<SessionContext<T>, unknown>): Requirement<true, unknown>;
}

function authorityOf(url: string): string | undefined {
  const schemeEnd = url.indexOf("://");
  if (schemeEnd <= 0) {
    return undefined;
  }
  const start = schemeEnd + 3;
  let end = start;
  while (end < url.length && url[end] !== "/" && url[end] !== "?" && url[end] !== "#") {
    end += 1;
  }
  return url.slice(start, end);
}

function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }
  const host = request.headers.get("host") ?? authorityOf(request.url);
  if (host !== undefined && authorityOf(origin) === host) {
    return true;
  }
  try {
    return new URL(origin).host === (host ?? new URL(request.url).host);
  } catch {
    return false;
  }
}

const MAX_PREVIOUS_SECRETS = 4;

function assertSessionOptions<T>(options: SessionManagerOptions<T>): void {
  const encoder = new TextEncoder();
  if (encoder.encode(options.secret).length < 32) {
    throw new TypeError("session secret must be at least 32 bytes");
  }
  const previous = options.previousSecrets ?? [];
  if (!Array.isArray(previous) || previous.length > MAX_PREVIOUS_SECRETS) {
    throw new TypeError(
      `previousSecrets must be an array of at most ${MAX_PREVIOUS_SECRETS} secrets`,
    );
  }
  const seen = new Set<string>([options.secret]);
  for (const secret of previous) {
    if (typeof secret !== "string" || encoder.encode(secret).length < 32) {
      throw new TypeError("each previous secret must be at least 32 bytes");
    }
    if (seen.has(secret)) {
      throw new TypeError("previousSecrets must not repeat the current or another previous secret");
    }
    seen.add(secret);
  }
  if (
    options.ttlSeconds !== undefined &&
    (!Number.isFinite(options.ttlSeconds) || options.ttlSeconds <= 0)
  ) {
    throw new TypeError("ttlSeconds must be a positive finite number");
  }
  assertSessionVersion(options.version);
}

function csrfRequirementFor<T>(
  verifyCsrfToken: (sessionId: string, token: string) => Promise<boolean>,
  sessionReq: Requirement<SessionContext<T>, unknown>,
): Requirement<true, unknown> {
  return Object.freeze({
    ...requirement(
      "csrf",
      async (request, _ctx, [session]): Promise<RequirementResult<true>> => {
        if (request.headers.get("sec-fetch-site") === "cross-site" || !originAllowed(request)) {
          return { ok: false, response: json(403, { error: "csrf_failed" }) };
        }
        const token = request.headers.get(CSRF_TOKEN_HEADER);
        if (token === null || !(await verifyCsrfToken(session.id, token))) {
          return { ok: false, response: json(403, { error: "csrf_failed" }) };
        }
        return { ok: true, value: true };
      },
      {
        deps: [sessionReq],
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
    kamskiHeaderName: CSRF_TOKEN_HEADER,
    kamskiKind: "csrf" as const,
  });
}

function sessionRequirementFor<T>(
  readSession: (request: Request) => Promise<Session<T> | null>,
  destroySessionById: (id: string) => Promise<{ setCookie: string; csrfSetCookie: string }>,
  cookieName: string,
): Requirement<SessionContext<T>, unknown> {
  return Object.freeze({
    ...requirement<SessionContext<T>, unknown>(
      "session",
      async (request) => {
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
  });
}

interface SessionRequirements<T> {
  csrfRequirement(session: Requirement<SessionContext<T>, unknown>): Requirement<true, unknown>;
  sessionRequirement(): Requirement<SessionContext<T>, unknown>;
}

type ReadSession<T> = (request: Request) => Promise<Session<T> | null>;
type DestroySessionById = (id: string) => Promise<{ setCookie: string; csrfSetCookie: string }>;
type VerifyCsrfToken = (sessionId: string, token: string) => Promise<boolean>;

function createSessionRequirements<T>(args: {
  cookieName: string;
  destroySessionById: DestroySessionById;
  readSession: ReadSession<T>;
  verifyCsrfToken: VerifyCsrfToken;
}): SessionRequirements<T> {
  const csrfRequirements = new WeakMap<
    Requirement<SessionContext<T>, unknown>,
    Requirement<true, unknown>
  >();
  let sessionReq: Requirement<SessionContext<T>, unknown> | null = null;
  return {
    csrfRequirement: (requiredSession): Requirement<true, unknown> => {
      let csrfReq = csrfRequirements.get(requiredSession);
      if (csrfReq === undefined) {
        csrfReq = csrfRequirementFor(args.verifyCsrfToken, requiredSession);
        csrfRequirements.set(requiredSession, csrfReq);
      }
      return csrfReq;
    },
    sessionRequirement: (): Requirement<SessionContext<T>, unknown> => {
      sessionReq ??= sessionRequirementFor(
        args.readSession,
        args.destroySessionById,
        args.cookieName,
      );
      return sessionReq;
    },
  };
}

export function createSessionManager<T>(options: SessionManagerOptions<T>): SessionManager<T> {
  assertSessionOptions(options);
  const { store } = options,
    { cookieName, csrfCookieName, sameSite, secure } = resolveSessionCookieOptions(options),
    sliding = resolveSlidingExpiration(options.slidingExpiration, options.ttlSeconds),
    maxLifetimeMs = sliding?.maxLifetimeMs,
    { sign, verifySigners } = createSessionSigners(options.secret, options.previousSecrets),
    renewedRequests = new WeakSet<Request>();
  const verifiedSessionId = createVerifiedSessionId(cookieName, verifySigners),
    issueCsrfToken = async (sessionId: string): Promise<string> => sign(`csrf:${sessionId}`);
  const cookies = createSessionCookies({
    cookieName,
    csrfCookieName,
    issueCsrfToken,
    sameSite,
    secure,
    sign,
    ttlSeconds: options.ttlSeconds,
  });
  const updateExisting = createUpdateExisting(store);
  const revalidateVersion = async (
    id: string,
    data: T,
    expiresAt: number | undefined,
  ): Promise<T | null> =>
    revalidateData({
      data,
      expiresAt,
      id,
      store,
      ttlSeconds: options.ttlSeconds,
      updateExisting,
      version: options.version,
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
    const data = await revalidateVersion(id, entry.data, entry.expiresAt);
    if (data === null) {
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
      const current = await store.get(id);
      if (current === undefined || sessionEntryExpired(current)) {
        return null;
      }
      const ttlSeconds =
        remainingMs === undefined
          ? sliding.ttlSeconds
          : Math.min(sliding.ttlSeconds, remainingMs / 1000);
      if (!(await updateExisting(id, data, ttlSeconds))) {
        return null;
      }
      const maxAge = Math.floor(ttlSeconds),
        [sessionCookie, csrfCookie] = await Promise.all([
          cookies.sessionCookieFor(id, maxAge),
          cookies.csrfCookieFor(id, maxAge),
        ]);
      queueResponseSetCookie(request, sessionCookie);
      queueResponseSetCookie(request, csrfCookie);
      return { data, id };
    }
    return { data, id };
  };
  const destroySessionById = async (
    id: string,
  ): Promise<{ setCookie: string; csrfSetCookie: string }> => {
    await store.delete(id);
    return cookies.clearedCookies();
  };
  const issueSession = async (
    data: T,
  ): Promise<{ session: Session<T>; setCookie: string; csrfSetCookie: string }> => {
    const id =
      maxLifetimeMs === undefined ? crypto.randomUUID() : `${Date.now()}.${crypto.randomUUID()}`;
    await store.set(id, data, { ttlSeconds: options.ttlSeconds });
    const [setCookie, csrfSetCookie] = await Promise.all([
      cookies.sessionCookieFor(id),
      cookies.csrfCookieFor(id),
    ]);
    return { csrfSetCookie, session: { data, id }, setCookie };
  };
  const requirements = createSessionRequirements<T>({
    cookieName,
    destroySessionById,
    readSession,
    verifyCsrfToken: createCsrfVerifier(verifySigners),
  });
  return {
    ...requirements,
    createSession: issueSession,
    destroySession: async (
      request: Request,
    ): Promise<{ setCookie: string; csrfSetCookie: string }> => {
      const id = await verifiedSessionId(request);
      if (id !== null) {
        return destroySessionById(id);
      }
      return cookies.clearedCookies();
    },
    destroySessionById,
    issueCsrfToken,
    readSession,
    rotateSession: async (
      request: Request,
      data: T,
    ): Promise<{ session: Session<T>; setCookie: string; csrfSetCookie: string }> => {
      const oldId = await verifiedSessionId(request);
      if (oldId !== null) {
        await store.delete(oldId);
      }
      return issueSession(data);
    },
    updateSession: async (id: string, data: T): Promise<void> => {
      let { ttlSeconds } = options;
      if (sliding?.maxLifetimeMs !== undefined) {
        const remainingMs = capRemainingMs(id, sliding.maxLifetimeMs);
        if (remainingMs <= 0) {
          await store.delete(id);
          return;
        }
        ttlSeconds = Math.min(sliding.ttlSeconds, remainingMs / 1000);
      }
      await updateExisting(id, data, ttlSeconds);
    },
  };
}
