export const DEFAULT_COOKIE_NAME = "kamski_session";

export const DEFAULT_CSRF_COOKIE_NAME = "kamski_csrf";

const SIGN_CACHE_LIMIT = 1024;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

const textEncoder = new TextEncoder();

export function timingSafeEqual(a: string, b: string): boolean {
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
        if (cookies.has(name)) {
          cookies.delete(name);
          cookies.set(`\0duplicate:${name}`, "");
        } else if (!cookies.has(`\0duplicate:${name}`)) {
          cookies.set(name, part.slice(eq + 1).trim());
        }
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

export function createVerifiedSessionId(
  cookieName: string,
  signers: readonly Signer[],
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
    const id = value.slice(0, dot);
    if (!/^(?:\d+\.)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(id)) {
      return null;
    }
    const presented = value.slice(dot + 1),
      expected = await Promise.all(signers.map(async (sign) => sign(`session:${id}`)));
    return expected.some((candidate) => timingSafeEqual(presented, candidate)) ? id : null;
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
  clearedCsrfCookie(): string;
  clearedSessionCookie(): string;
}

export function createSessionCookies(args: {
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
      serializeCookie(cookieName, `${sessionId}.${await sign(`session:${sessionId}`)}`, {
        maxAge,
        secure,
      }),
  };
}

export function createCsrfVerifier(
  signers: readonly Signer[],
): (sessionId: string, token: string) => Promise<boolean> {
  return async (sessionId: string, token: string): Promise<boolean> => {
    const expected = await Promise.all(signers.map(async (sign) => sign(`csrf:${sessionId}`)));
    return expected.some((candidate) => timingSafeEqual(token, candidate));
  };
}

export function createSessionSigners(
  secret: string,
  previousSecrets: readonly string[] | undefined,
): { sign: Signer; verifySigners: Signer[] } {
  const sign = createSigner(secret);
  return {
    sign,
    verifySigners: [sign, ...(previousSecrets ?? []).map((previous) => createSigner(previous))],
  };
}
