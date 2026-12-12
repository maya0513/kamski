export const DEFAULT_COOKIE_NAME = "kamski_session";

export const DEFAULT_CSRF_COOKIE_NAME = "kamski_csrf";

export type SessionSameSite = "Lax" | "Strict";

export interface SessionCookieOptions {
  cookieName?: string | undefined;
  csrfCookieName?: string | undefined;
  secure?: boolean | undefined;
  sameSite?: SessionSameSite | undefined;
  hostPrefix?: boolean | undefined;
}

export interface ResolvedSessionCookieOptions {
  cookieName: string;
  csrfCookieName: string;
  secure: boolean;
  sameSite: SessionSameSite;
}

const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

function hasCookiePrefix(name: string, prefix: string): boolean {
  return name.toLowerCase().startsWith(prefix);
}

function assertCookieNameTokens(options: SessionCookieOptions): void {
  for (const name of [options.cookieName, options.csrfCookieName]) {
    if (name !== undefined && !COOKIE_NAME.test(name)) {
      throw new TypeError("cookie names must be RFC 6265 tokens");
    }
  }
}

export function resolveSessionCookieOptions(
  options: SessionCookieOptions,
): ResolvedSessionCookieOptions {
  assertCookieNameTokens(options);
  const declaredSameSite: unknown = options.sameSite;
  if (
    declaredSameSite !== undefined &&
    declaredSameSite !== "Lax" &&
    declaredSameSite !== "Strict"
  ) {
    throw new TypeError('sameSite must be "Lax" or "Strict"');
  }
  if (options.hostPrefix !== undefined && typeof options.hostPrefix !== "boolean") {
    throw new TypeError("hostPrefix must be a boolean");
  }
  const secure = options.secure ?? true,
    baseCookieName = options.cookieName ?? DEFAULT_COOKIE_NAME,
    baseCsrfCookieName = options.csrfCookieName ?? DEFAULT_CSRF_COOKIE_NAME;
  if (
    options.hostPrefix === true &&
    (hasCookiePrefix(baseCookieName, "__host-") || hasCookiePrefix(baseCsrfCookieName, "__host-"))
  ) {
    throw new TypeError(
      "hostPrefix adds the __Host- prefix; declare cookieName and csrfCookieName without it",
    );
  }
  const cookieName = options.hostPrefix === true ? `__Host-${baseCookieName}` : baseCookieName,
    csrfCookieName =
      options.hostPrefix === true ? `__Host-${baseCsrfCookieName}` : baseCsrfCookieName;
  if (cookieName === csrfCookieName) {
    throw new TypeError("session and CSRF cookie names must differ");
  }
  if (
    !secure &&
    [cookieName, csrfCookieName].some(
      (name) => hasCookiePrefix(name, "__host-") || hasCookiePrefix(name, "__secure-"),
    )
  ) {
    throw new TypeError("__Host- and __Secure- cookie names require secure cookies");
  }
  return { cookieName, csrfCookieName, sameSite: options.sameSite ?? "Lax", secure };
}

const SIGN_CACHE_LIMIT = 1024;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

const textEncoder = new TextEncoder();

export const SIGNATURE_LENGTH = 43;

export function timingSafeEqual(presented: string, expected: string): boolean {
  let diff = presented.length === SIGNATURE_LENGTH ? 0 : 1;
  for (let i = 0; i < SIGNATURE_LENGTH; i += 1) {
    diff += Math.abs(presented.charCodeAt(i) - expected.charCodeAt(i));
  }
  return diff === 0;
}

export function parseCookies(request: Request): Map<string, string> {
  const header = request.headers.get("cookie"),
    cookies = new Map<string, string>();
  if (header === null) {
    return cookies;
  }
  let duplicates: Set<string> | null = null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1) {
      const name = part.slice(0, eq).trim();
      if (name !== "") {
        if (cookies.has(name)) {
          cookies.delete(name);
          duplicates ??= new Set<string>();
          duplicates.add(name);
        } else if (duplicates === null || !duplicates.has(name)) {
          cookies.set(name, part.slice(eq + 1).trim());
        }
      }
    }
  }
  return cookies;
}

export function cookieValue(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (header === null) {
    return undefined;
  }
  let found: string | null = null;
  let start = 0;
  for (;;) {
    const semi = header.indexOf(";", start),
      end = semi === -1 ? header.length : semi,
      eq = header.indexOf("=", start);
    if (eq !== -1 && eq < end && header.slice(start, eq).trim() === name) {
      if (found !== null) {
        return undefined;
      }
      found = header.slice(eq + 1, end).trim();
    }
    if (semi === -1) {
      return found ?? undefined;
    }
    start = semi + 1;
  }
}

function serializeCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean;
    maxAge: number | undefined;
    sameSite: SessionSameSite;
    secure: boolean;
  },
): string {
  const parts = [`${name}=${value}`, "Path=/"];
  if (options.httpOnly !== false) {
    parts.push("HttpOnly");
  }
  parts.push(`SameSite=${options.sameSite}`);
  if (options.maxAge !== undefined) {
    parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  }
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function createSigner(secret: string): (payload: string) => Promise<string> {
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

export type Signer = (payload: string) => Promise<string>;

export type Signers = readonly [Signer, ...Signer[]];

export async function verifyAgainstSigners(
  signers: Signers,
  payload: string,
  presented: string,
): Promise<boolean> {
  if (signers.length === 1) {
    return timingSafeEqual(presented, await signers[0](payload));
  }
  const expected = await Promise.all(signers.map((sign) => sign(payload)));
  let ok = false;
  for (const candidate of expected) {
    ok = timingSafeEqual(presented, candidate) || ok;
  }
  return ok;
}

export function createVerifiedSessionId(
  cookieName: string,
  signers: Signers,
): (request: Request) => Promise<string | null> {
  const verifiedIds = new WeakMap<Request, Promise<string | null>>();
  const verifySessionId = async (request: Request): Promise<string | null> => {
    const value = cookieValue(request, cookieName);
    if (value === undefined) {
      return null;
    }
    const dot = value.lastIndexOf(".");
    if (dot === -1) {
      return null;
    }
    const id = value.slice(0, dot);
    if (!/^(?:\d+\.)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(id)) {
      return null;
    }
    const presented = value.slice(dot + 1);
    return (await verifyAgainstSigners(signers, `session:${id}`, presented)) ? id : null;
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

export interface SessionCookies {
  csrfCookieFor(sessionId: string, maxAge?: number): Promise<string>;
  sessionCookieFor(sessionId: string, maxAge?: number): Promise<string>;
  clearedCookies(): { csrfSetCookie: string; setCookie: string };
}

export function createSessionCookies(args: {
  cookieName: string;
  csrfCookieName: string;
  sameSite: SessionSameSite;
  secure: boolean;
  ttlSeconds: number | undefined;
  sign: Signer;
  issueCsrfToken(sessionId: string): Promise<string>;
}): SessionCookies {
  const { cookieName, csrfCookieName, sameSite, secure, ttlSeconds, sign } = args;
  const clearedCsrf = serializeCookie(csrfCookieName, "", {
      httpOnly: false,
      maxAge: 0,
      sameSite,
      secure,
    }),
    clearedSession = serializeCookie(cookieName, "", { maxAge: 0, sameSite, secure });
  return {
    clearedCookies: (): { csrfSetCookie: string; setCookie: string } => ({
      csrfSetCookie: clearedCsrf,
      setCookie: clearedSession,
    }),
    csrfCookieFor: async (
      sessionId: string,
      maxAge: number | undefined = ttlSeconds,
    ): Promise<string> =>
      serializeCookie(csrfCookieName, await args.issueCsrfToken(sessionId), {
        httpOnly: false,
        maxAge,
        sameSite,
        secure,
      }),
    sessionCookieFor: async (
      sessionId: string,
      maxAge: number | undefined = ttlSeconds,
    ): Promise<string> =>
      serializeCookie(cookieName, `${sessionId}.${await sign(`session:${sessionId}`)}`, {
        maxAge,
        sameSite,
        secure,
      }),
  };
}

export function createCsrfVerifier(
  signers: Signers,
): (sessionId: string, token: string) => Promise<boolean> {
  return (sessionId: string, token: string): Promise<boolean> =>
    verifyAgainstSigners(signers, `csrf:${sessionId}`, token);
}

export function createSessionSigners(
  secret: string,
  previousSecrets: readonly string[] | undefined,
): { sign: Signer; verifySigners: Signers } {
  const sign = createSigner(secret);
  return {
    sign,
    verifySigners: [sign, ...(previousSecrets ?? []).map((previous) => createSigner(previous))],
  };
}
