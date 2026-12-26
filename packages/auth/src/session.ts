import type { Requirement } from "@kamski-js/backend";
import { createSessionRequirements } from "./session-requirements.ts";
import {
  isSafeReturnPath,
  queueResponseSetCookie,
  registerGuardedStore,
  requestUrlParts,
  withReturnPath,
} from "@kamski-js/core/internal";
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
import { assertSessionStore, type SessionStore } from "@kamski-js/stores";
import { assertSessionVersion, createUpdateExisting, revalidateData } from "./session-version.ts";
import {
  capRemainingMs,
  resolveSlidingExpiration,
  sessionReadDecision,
  type SlidingExpirationOptions,
} from "./session-sliding.ts";

export { CSRF_TOKEN_HEADER } from "./session-cookies.ts";

const encoder = new TextEncoder();

export interface Session<T> {
  id: string;
  data: T;
}

export interface SessionContext<T> extends Session<T> {
  destroy(): Promise<void>;
}

export interface SessionVersionOptions<T, Ctx = unknown> {
  of(data: T): number;
  current(data: T, ctx: Readonly<Ctx>): Promise<number>;
  refresh?(data: T, ctx: Readonly<Ctx>): Promise<T | null>;
}

export interface SessionManagerOptions<T, Ctx = unknown> {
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
  version?: SessionVersionOptions<T, Ctx> | undefined;
}

export interface IssuedSession<T> extends SessionCookiePair {
  session: Session<T>;
}

export type SessionGuardResult<T> =
  | { ok: true; session: Session<T> }
  | { ok: false; redirectTo: string };

export interface SessionManager<T, Ctx = unknown, Versioned extends boolean = false> {
  createSession(data: T): Promise<IssuedSession<T>>;
  readSession(
    request: Request,
    ...ctx: Versioned extends true ? [ctx: Readonly<Ctx>] : [ctx?: Readonly<Ctx>]
  ): Promise<Session<T> | null>;
  updateSession(id: string, data: T): Promise<void>;
  rotateSession(request: Request, data: T): Promise<IssuedSession<T>>;
  destroySession(request: Request): Promise<SessionCookiePair>;
  destroySessionById(id: string): Promise<SessionCookiePair>;
  issueCsrfToken(sessionId: string): Promise<string>;
  requireSession(
    request: Request,
    ...args: Versioned extends true
      ? [ctx: Readonly<Ctx>, redirectTo: string]
      : [ctx: Readonly<Ctx>, redirectTo: string] | [redirectTo: string]
  ): Promise<SessionGuardResult<T>>;
  sessionRequirement(): Requirement<SessionContext<T>, Ctx>;
  csrfRequirement(session: Requirement<SessionContext<T>, Ctx>): Requirement<true, Ctx>;
}

const MAX_PREVIOUS_SECRETS = 4;

function assertSessionOptions<T, Ctx>(options: SessionManagerOptions<T, Ctx>): void {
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
  assertSessionStore(options.store, "session manager store");
}

async function requireSessionWith<T, Ctx>(args: {
  ctx: Readonly<Ctx> | undefined;
  readSession(request: Request, ctx: Readonly<Ctx> | undefined): Promise<Session<T> | null>;
  redirectTo: string;
  request: Request;
}): Promise<SessionGuardResult<T>> {
  const session = await args.readSession(args.request, args.ctx);
  if (session !== null) {
    return { ok: true, session };
  }
  if (!isSafeReturnPath(args.redirectTo)) {
    return { ok: false, redirectTo: args.redirectTo };
  }
  const parts = requestUrlParts(args.request.url);
  return {
    ok: false,
    redirectTo: withReturnPath(args.redirectTo, `${parts.pathname}${parts.search}`),
  };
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

function createRevalidateVersion<T, Ctx>(args: {
  store: SessionStore<T>;
  ttlSeconds: number | undefined;
  updateExisting(id: string, data: T, ttlSeconds: number | undefined): Promise<boolean>;
  version: SessionVersionOptions<T, Ctx> | undefined;
}): (call: {
  ctx: Readonly<Ctx> | undefined;
  data: T;
  expiresAt: number | undefined;
  id: string;
}) => Promise<T | null> {
  return async (call) => {
    const result = await revalidateData({ ...args, ...call });
    return result;
  };
}

export function createSessionManager<T, Ctx>(
  options: SessionManagerOptions<T, Ctx> & { version: SessionVersionOptions<T, Ctx> },
): SessionManager<T, Ctx, true>;
export function createSessionManager<T, Ctx = unknown>(
  options: SessionManagerOptions<T, Ctx> & { version?: undefined },
): SessionManager<T, Ctx>;
export function createSessionManager<T, Ctx = unknown>(
  options: SessionManagerOptions<T, Ctx>,
): SessionManager<T, Ctx, boolean> {
  assertSessionOptions(options);
  const { store } = options,
    { cookieName, csrfCookieName, sameSite, secure } = resolveSessionCookieOptions(options);
  registerGuardedStore(
    "session store",
    `session manager with cookie ${JSON.stringify(cookieName)}`,
    store.scope,
  );
  const sliding = resolveSlidingExpiration(options.slidingExpiration, options.ttlSeconds),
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
  const readSession = async (request: Request, ctx?: Readonly<Ctx>): Promise<Session<T> | null> => {
    const id = await verifiedSessionId(request);
    if (id === null) {
      return null;
    }
    const entry = await store.get(id);
    if (entry === undefined || sessionEntryExpired(entry)) {
      return null;
    }
    const data = await revalidateVersion({ ctx, data: entry.data, expiresAt: entry.expiresAt, id });
    if (data === null) {
      return null;
    }
    const remainingMs = maxLifetimeMs === undefined ? undefined : capRemainingMs(id, maxLifetimeMs),
      decision = sessionReadDecision({
        alreadyRenewed: renewedRequests.has(request),
        expiresAt: entry.expiresAt,
        now: Date.now(),
        remainingMs,
        sliding,
      });
    if (decision.kind === "cap-exceeded") {
      await store.delete(id);
      return null;
    }
    if (decision.kind === "renew") {
      renewedRequests.add(request);
      const current = await store.get(id);
      if (current === undefined || sessionEntryExpired(current)) {
        return null;
      }
      const { ttlSeconds } = decision;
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
  const requirements = createSessionRequirements<T, Ctx>({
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
      ...args: [Readonly<Ctx>, string] | [string]
    ): Promise<SessionGuardResult<T>> => {
      const [ctx, redirectTo] = args.length === 1 ? [undefined, args[0]] : args;
      const result = await requireSessionWith({ ctx, readSession, redirectTo, request });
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
