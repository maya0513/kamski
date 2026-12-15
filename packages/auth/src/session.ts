import type { Requirement } from "@kamski-js/backend";
import { createSessionRequirements } from "./session-requirements.ts";
import { isSafeReturnPath, queueResponseSetCookie, withReturnPath } from "@kamski-js/core/internal";
import {
  createCsrfVerifier,
  createSessionCookies,
  createSessionSigners,
  createVerifiedSessionId,
  resolveSessionCookieOptions,
  type SessionCookiePair,
  type SessionSameSite,
} from "./session-cookies.ts";
import { sessionEntryExpired } from "@kamski-js/stores/internal";
import type { SessionStore } from "@kamski-js/stores";
import { assertSessionVersion, createUpdateExisting, revalidateData } from "./session-version.ts";
import {
  capRemainingMs,
  resolveSlidingExpiration,
  type SlidingExpirationOptions,
} from "./session-sliding.ts";

export { CSRF_TOKEN_HEADER } from "./session-cookies.ts";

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

export interface IssuedSession<T> extends SessionCookiePair {
  session: Session<T>;
}

export type SessionGuardResult<T> =
  | { ok: true; session: Session<T> }
  | { ok: false; redirectTo: string };

export interface SessionManager<T> {
  createSession(data: T): Promise<IssuedSession<T>>;
  readSession(request: Request): Promise<Session<T> | null>;
  updateSession(id: string, data: T): Promise<void>;
  rotateSession(request: Request, data: T): Promise<IssuedSession<T>>;
  destroySession(request: Request): Promise<SessionCookiePair>;
  destroySessionById(id: string): Promise<SessionCookiePair>;
  issueCsrfToken(sessionId: string): Promise<string>;
  requireSession(request: Request, redirectTo: string): Promise<SessionGuardResult<T>>;
  sessionRequirement(): Requirement<SessionContext<T>, unknown>;
  csrfRequirement(session: Requirement<SessionContext<T>, unknown>): Requirement<true, unknown>;
}

const MAX_PREVIOUS_SECRETS = 4;

function assertSessionOptions<T>(options: SessionManagerOptions<T>): void {
  const encoder = new TextEncoder();
  if (typeof options.secret !== "string") {
    throw new TypeError("session secret must be at least 32 bytes");
  }
  if (encoder.encode(options.secret).length < 32) {
    throw new Error("session secret must be at least 32 bytes");
  }
  const previous = options.previousSecrets ?? [];
  if (!Array.isArray(previous)) {
    throw new TypeError(
      `previousSecrets must be an array of at most ${MAX_PREVIOUS_SECRETS} secrets`,
    );
  }
  if (previous.length > MAX_PREVIOUS_SECRETS) {
    throw new Error(`previousSecrets must be an array of at most ${MAX_PREVIOUS_SECRETS} secrets`);
  }
  const seen = new Set<string>([options.secret]);
  for (const secret of previous) {
    if (typeof secret !== "string") {
      throw new TypeError("each previous secret must be at least 32 bytes");
    }
    if (encoder.encode(secret).length < 32) {
      throw new Error("each previous secret must be at least 32 bytes");
    }
    if (seen.has(secret)) {
      throw new Error("previousSecrets must not repeat the current or another previous secret");
    }
    seen.add(secret);
  }
  if (options.ttlSeconds !== undefined && typeof options.ttlSeconds !== "number") {
    throw new TypeError("ttlSeconds must be a positive finite number");
  }
  if (
    options.ttlSeconds !== undefined &&
    (!Number.isFinite(options.ttlSeconds) || options.ttlSeconds <= 0)
  ) {
    throw new Error("ttlSeconds must be a positive finite number");
  }
  assertSessionVersion(options.version);
}

async function requireSessionWith<T>(
  readSession: (request: Request) => Promise<Session<T> | null>,
  request: Request,
  redirectTo: string,
): Promise<SessionGuardResult<T>> {
  const session = await readSession(request);
  if (session !== null) {
    return { ok: true, session };
  }
  if (!isSafeReturnPath(redirectTo)) {
    return { ok: false, redirectTo };
  }
  const url = new URL(request.url);
  return { ok: false, redirectTo: withReturnPath(redirectTo, `${url.pathname}${url.search}`) };
}

async function destroySessionWith(args: {
  cookies: { clearedCookies(): SessionCookiePair };
  destroySessionById(id: string): Promise<SessionCookiePair>;
  request: Request;
  verifiedSessionId(request: Request): Promise<string | null>;
}): Promise<SessionCookiePair> {
  const id = await args.verifiedSessionId(args.request);
  if (id !== null) {
    const result = await args.destroySessionById(id);
    return result;
  }
  return args.cookies.clearedCookies();
}

async function rotateSessionWith<T>(args: {
  data: T;
  issueSession(data: T): Promise<IssuedSession<T>>;
  request: Request;
  store: SessionStore<T>;
  verifiedSessionId(request: Request): Promise<string | null>;
}): Promise<IssuedSession<T>> {
  const oldId = await args.verifiedSessionId(args.request);
  if (oldId !== null) {
    await args.store.delete(oldId);
  }
  const result = await args.issueSession(args.data);
  return result;
}

function sessionTtlSeconds(
  ttlSeconds: number | undefined,
  sliding: ReturnType<typeof resolveSlidingExpiration>,
  id: string,
): number | undefined | null {
  if (sliding?.maxLifetimeMs === undefined) {
    return ttlSeconds;
  }
  const remainingMs = capRemainingMs(id, sliding.maxLifetimeMs);
  return remainingMs <= 0 ? null : Math.min(sliding.ttlSeconds, remainingMs / 1000);
}

function createRevalidateVersion<T>(args: {
  store: SessionStore<T>;
  ttlSeconds: number | undefined;
  updateExisting(id: string, data: T, ttlSeconds: number | undefined): Promise<boolean>;
  version: SessionVersionOptions<T> | undefined;
}): (id: string, data: T, expiresAt: number | undefined) => Promise<T | null> {
  return async (id, data, expiresAt) => {
    const result = await revalidateData({ ...args, data, expiresAt, id });
    return result;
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
  const revalidateVersion = createRevalidateVersion({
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
  const destroySessionById = async (id: string): Promise<SessionCookiePair> => {
    await store.delete(id);
    return cookies.clearedCookies();
  };
  const issueSession = async (data: T): Promise<IssuedSession<T>> => {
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
    csrfCookieName,
    destroySessionById,
    readSession,
    verifyCsrfToken: createCsrfVerifier(verifySigners),
  });
  return {
    ...requirements,
    createSession: issueSession,
    destroySession: async (request: Request): Promise<SessionCookiePair> => {
      const result = await destroySessionWith({
        cookies,
        destroySessionById,
        request,
        verifiedSessionId,
      });
      return result;
    },
    destroySessionById,
    issueCsrfToken,
    readSession,
    requireSession: async (
      request: Request,
      redirectTo: string,
    ): Promise<SessionGuardResult<T>> => {
      const result = await requireSessionWith(readSession, request, redirectTo);
      return result;
    },
    rotateSession: async (request: Request, data: T): Promise<IssuedSession<T>> => {
      const result = await rotateSessionWith({
        data,
        issueSession,
        request,
        store,
        verifiedSessionId,
      });
      return result;
    },
    updateSession: async (id: string, data: T): Promise<void> => {
      const ttlSeconds = sessionTtlSeconds(options.ttlSeconds, sliding, id);
      if (ttlSeconds === null) {
        await store.delete(id);
        return;
      }
      await updateExisting(id, data, ttlSeconds);
    },
  };
}
