import { base64UrlEncode } from "./auth-state.ts";

export const SIGNATURE_LENGTH = 43;

export type Signer = (payload: string) => Promise<string>;

const SIGN_CACHE_LIMIT = 1000;
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const SESSION_ID_PATTERN =
  /^(?:[0-9]+\.)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function assertCookieName(name: unknown): asserts name is string {
  if (typeof name !== "string" || !COOKIE_NAME_PATTERN.test(name)) {
    const message = `cookie name ${JSON.stringify(name)} must be an RFC 6265 token`;
    if (typeof name !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
}

export interface CookieNames {
  csrfCookieName: string;
  sessionCookieName: string;
}

export function resolveCookieNames(options: {
  cookieName?: string | undefined;
  csrfCookieName?: string | undefined;
  hostPrefix?: boolean | undefined;
  secure?: boolean | undefined;
}): CookieNames {
  if (options.hostPrefix !== undefined && typeof options.hostPrefix !== "boolean") {
    throw new TypeError("hostPrefix must be a boolean");
  }
  const declaredSession = options.cookieName ?? "kamski_session",
    declaredCsrf = options.csrfCookieName ?? "kamski_csrf";
  assertCookieName(declaredSession);
  assertCookieName(declaredCsrf);
  if (
    options.hostPrefix === true &&
    (/^__host-/iu.test(declaredSession) || /^__host-/iu.test(declaredCsrf))
  ) {
    throw new Error(
      "hostPrefix adds the __Host- prefix: declare cookieName and csrfCookieName without it",
    );
  }
  const sessionCookieName =
      options.hostPrefix === true ? `__Host-${declaredSession}` : declaredSession,
    csrfCookieName = options.hostPrefix === true ? `__Host-${declaredCsrf}` : declaredCsrf;
  if (sessionCookieName === csrfCookieName) {
    throw new Error("session and CSRF cookie names must differ");
  }
  if (
    options.secure === false &&
    (/^__(?:host|secure)-/iu.test(sessionCookieName) ||
      /^__(?:host|secure)-/iu.test(csrfCookieName))
  ) {
    throw new Error("__Host- and __Secure- cookie names require secure cookies");
  }
  return { csrfCookieName, sessionCookieName };
}

export interface CookieAttributes {
  httpOnly: boolean;
  maxAgeSeconds?: number | undefined;
  sameSite: "Lax" | "Strict";
  secure: boolean;
}

export function setCookieValue(name: string, value: string, attributes: CookieAttributes): string {
  const parts = [`${name}=${value}`, "Path=/"];
  if (attributes.httpOnly) {
    parts.push("HttpOnly");
  }
  parts.push(`SameSite=${attributes.sameSite}`);
  if (attributes.maxAgeSeconds !== undefined) {
    parts.push(`Max-Age=${Math.floor(attributes.maxAgeSeconds)}`);
  }
  if (attributes.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function cookieHeaderValue(header: string, name: string): string | undefined {
  let found: string | null = null;
  for (const segment of header.split(";")) {
    const equals = segment.indexOf("=");
    if (equals !== -1 && segment.slice(0, equals).trim() === name) {
      if (found !== null) {
        return undefined;
      }
      found = segment.slice(equals + 1).trim();
    }
  }
  return found ?? undefined;
}

export function cookieValue(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  return header === null ? undefined : cookieHeaderValue(header, name);
}

export function timingSafeEqual(left: string, right: string): boolean {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left.codePointAt(index) ?? 0) ^ (right.codePointAt(index) ?? 0);
  }
  return difference === 0;
}

export function createSigner(secret: string): Signer {
  const key = crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    ),
    cache = new Map<string, string>();
  return async (payload: string): Promise<string> => {
    const cached = cache.get(payload);
    if (cached !== undefined) {
      return cached;
    }
    const signature = base64UrlEncode(
      new Uint8Array(
        await crypto.subtle.sign("HMAC", await key, new TextEncoder().encode(payload)),
      ),
    );
    if (cache.size >= SIGN_CACHE_LIMIT) {
      cache.clear();
    }
    cache.set(payload, signature);
    return signature;
  };
}

export function createVerifiedSessionId(
  cookieName: string,
  signers: readonly Signer[],
): (request: Request) => Promise<string | null> {
  const cache = new WeakMap<Request, Promise<string | null>>();
  const verify = async (request: Request): Promise<string | null> => {
    const value = cookieValue(request, cookieName);
    if (value === undefined || value.length <= SIGNATURE_LENGTH) {
      return null;
    }
    const separator = value.length - SIGNATURE_LENGTH - 1,
      id = value.slice(0, separator),
      signature = value.slice(separator + 1);
    if (value[separator] !== "." || !SESSION_ID_PATTERN.test(id)) {
      return null;
    }
    for (const sign of signers) {
      if (timingSafeEqual(await sign(`session:${id}`), signature)) {
        return id;
      }
    }
    return null;
  };
  return (request: Request): Promise<string | null> => {
    const cached = cache.get(request);
    if (cached !== undefined) {
      return cached;
    }
    const pending = verify(request);
    cache.set(request, pending);
    return pending;
  };
}
