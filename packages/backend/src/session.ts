import {
  json,
  requirement,
  type Requirement,
  type RequirementResult,
} from "./endpoints/endpoint.ts";
import { queueResponseSetCookie } from "./endpoints/queued-cookies.ts";
import {
  capRemainingMs,
  resolveSlidingExpiration,
  type SlidingExpirationOptions,
} from "./session-sliding.ts";

export type { SlidingExpirationOptions } from "./session-sliding.ts";

export interface SessionStoreSetOptions {
  ttlSeconds?: number | undefined;
}

export interface SessionStoreEntry<T> {
  data: T;
  expiresAt: number | undefined;
}

export interface SessionStore<T> {
  get(id: string): Promise<SessionStoreEntry<T> | undefined>;
  set(id: string, data: T, options?: SessionStoreSetOptions): Promise<void>;
  delete(id: string): Promise<void>;
}

export function createMemorySessionStore<T>(): SessionStore<T> {
  const sessions = new Map<string, { data: T; expiresAt: number | undefined }>();
  return {
    delete: async (id: string): Promise<void> => {
      sessions.delete(id);
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      const entry = sessions.get(id);
      if (entry === undefined) {
        return undefined;
      }
      if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
        sessions.delete(id);
        return undefined;
      }
      return { data: entry.data, expiresAt: entry.expiresAt };
    },
    set: async (id: string, data: T, options?: SessionStoreSetOptions): Promise<void> => {
      const now = Date.now();
      for (const [key, entry] of sessions) {
        if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
          sessions.delete(key);
        }
      }
      sessions.set(id, {
        data,
        expiresAt: options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000,
      });
    },
  };
}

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

const DEFAULT_COOKIE_NAME = "kamski_session";

const DEFAULT_CSRF_COOKIE_NAME = "kamski_csrf";

const SIGN_CACHE_LIMIT = 1024;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

const textEncoder = new TextEncoder();

function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = textEncoder.encode(a),
    bBytes = textEncoder.encode(b);
  let diff = aBytes.length === bBytes.length ? 0 : 1;
  const length = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < length; i += 1) {
    diff += aBytes[i] === bBytes[i] ? 0 : 1;
  }
  return diff === 0;
}

export function parseCookies(request: Request): Map<string, string> {
  const header = request.headers.get("cookie"),
    cookies = new Map<string, string>();
  if (header === null) {
    return cookies;
  }
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1) {
      const name = part.slice(0, eq).trim();
      if (name !== "") {
        cookies.set(name, part.slice(eq + 1).trim());
      }
    }
  }
  return cookies;
}

function serializeCookie(
  name: string,
  value: string,
  options: { httpOnly?: boolean; maxAge: number | undefined; secure: boolean },
): string {
  const parts = [`${name}=${value}`, "Path=/"];
  if (options.httpOnly !== false) {
    parts.push("HttpOnly");
  }
  parts.push("SameSite=Lax");
  if (options.maxAge !== undefined) {
    parts.push(`Max-Age=${options.maxAge}`);
  }
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function isExpired<T>(entry: SessionStoreEntry<T>): boolean {
  return entry.expiresAt !== undefined && entry.expiresAt <= Date.now();
}

function createSigner(secret: string): (payload: string) => Promise<string> {
  const keyPromise = crypto.subtle.importKey(
      "raw",
      textEncoder.encode(secret),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    ),
    signCache = new Map<string, string>();
  return async (payload: string): Promise<string> => {
    const cached = signCache.get(payload);
    if (cached !== undefined) {
      return cached;
    }
    const key = await keyPromise,
      signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(payload)),
      result = bytesToBase64Url(new Uint8Array(signature));
    if (signCache.size >= SIGN_CACHE_LIMIT) {
      signCache.clear();
    }
    signCache.set(payload, result);
    return result;
  };
}

type Signer = (payload: string) => Promise<string>;

function createVerifiedSessionId(
  cookieName: string,
  sign: Signer,
): (request: Request) => Promise<string | null> {
  const verifiedIds = new WeakMap<Request, Promise<string | null>>();
  const verifySessionId = async (request: Request): Promise<string | null> => {
    const value = parseCookies(request).get(cookieName);
    if (value === undefined) {
      return null;
    }
    const dot = value.lastIndexOf(".");
    if (dot === -1) {
      return null;
    }
    const id = value.slice(0, dot),
      expected = await sign(id);
    return timingSafeEqual(value.slice(dot + 1), expected) ? id : null;
  };
  return async (request: Request): Promise<string | null> => {
    let pending = verifiedIds.get(request);
    if (pending === undefined) {
      pending = verifySessionId(request);
      verifiedIds.set(request, pending);
    }
    return pending;
  };
}

interface SessionCookies {
  csrfCookieFor(sessionId: string, maxAge?: number): Promise<string>;
  sessionCookieFor(sessionId: string, maxAge?: number): Promise<string>;
  clearedCsrfCookie(): string;
  clearedSessionCookie(): string;
}

function createSessionCookies(args: {
  cookieName: string;
  csrfCookieName: string;
  secure: boolean;
  ttlSeconds: number | undefined;
  sign: Signer;
  issueCsrfToken(sessionId: string): Promise<string>;
}): SessionCookies {
  const { cookieName, csrfCookieName, secure, ttlSeconds, sign } = args;
  return {
    clearedCsrfCookie: (): string =>
      serializeCookie(csrfCookieName, "", { httpOnly: false, maxAge: 0, secure }),
    clearedSessionCookie: (): string => serializeCookie(cookieName, "", { maxAge: 0, secure }),
    csrfCookieFor: async (
      sessionId: string,
      maxAge: number | undefined = ttlSeconds,
    ): Promise<string> =>
      serializeCookie(csrfCookieName, await args.issueCsrfToken(sessionId), {
        httpOnly: false,
        maxAge,
        secure,
      }),
    sessionCookieFor: async (
      sessionId: string,
      maxAge: number | undefined = ttlSeconds,
    ): Promise<string> =>
      serializeCookie(cookieName, `${sessionId}.${await sign(sessionId)}`, {
        maxAge,
        secure,
      }),
  };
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
    if (entry === undefined || isExpired(entry)) {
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
