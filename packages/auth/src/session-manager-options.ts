import type { Requirement } from "@kamski-js/backend";
import { assertSessionStore, type SessionStore } from "@kamski-js/stores";
import type { SessionContext } from "./session-requirements.ts";
import type { SlidingExpirationOptions } from "./session-sliding.ts";
import type { SessionVersionOptions } from "./session-version.ts";

export interface Session<Data> {
  data: Data;
  id: string;
}

export interface SessionCookies {
  csrfSetCookie: string;
  setCookie: string;
}

export interface CreatedSession<Data> extends SessionCookies {
  session: Session<Data>;
}

export type SessionGuard<Data> =
  | { ok: true; session: Session<Data> }
  | { ok: false; redirectTo: string };

export interface SessionManagerOptions<Data, Ctx = unknown> {
  cookieName?: string | undefined;
  csrfCookieName?: string | undefined;
  hostPrefix?: boolean | undefined;
  previousSecrets?: readonly string[] | undefined;
  sameSite?: "Lax" | "Strict" | undefined;
  secret: string;
  secure?: boolean | undefined;
  slidingExpiration?: boolean | SlidingExpirationOptions | undefined;
  store: SessionStore<Data>;
  ttlSeconds?: number | undefined;
  version?: SessionVersionOptions<Data, Ctx> | undefined;
}

type ReadArgs<Ctx, Versioned extends boolean> = Versioned extends true ? [ctx: Ctx] : [ctx?: Ctx];
type RequireArgs<Ctx, Versioned extends boolean> = Versioned extends true
  ? [ctx: Ctx, redirectTo: string]
  : [ctxOrRedirectTo: Ctx | string, redirectTo?: string];

export interface SessionManager<Data, Ctx = unknown, Versioned extends boolean = false> {
  createSession(data: Data): Promise<CreatedSession<Data>>;
  csrfRequirement(
    sessionRequirement: Requirement<SessionContext<Data>, Ctx>,
  ): Requirement<true, Ctx>;
  destroyPresentedSession(request: Request): Promise<SessionCookies | null>;
  destroySession(request: Request): Promise<SessionCookies>;
  destroySessionById(id: string): Promise<SessionCookies>;
  issueCsrfToken(sessionId: string): Promise<string>;
  readSession(request: Request, ...args: ReadArgs<Ctx, Versioned>): Promise<Session<Data> | null>;
  requireSession(
    request: Request,
    ...args: RequireArgs<Ctx, Versioned>
  ): Promise<SessionGuard<Data>>;
  rotateSession(request: Request, data: Data): Promise<CreatedSession<Data>>;
  sessionRequirement(): Requirement<SessionContext<Data>, Ctx>;
  updateSession(id: string, data: Data): Promise<void>;
}

export function assertSessionManagerOptions<Data, Ctx>(
  options: SessionManagerOptions<Data, Ctx>,
): "Lax" | "Strict" {
  assertSecret(options as unknown as SessionManagerOptions<never, never>);
  assertStore(options.store);
  assertTtl(options.ttlSeconds);
  return assertSameSite(options.sameSite);
}

function secretBytes(secret: unknown): number {
  return typeof secret === "string" ? new TextEncoder().encode(secret).length : 0;
}

function assertSecret(options: SessionManagerOptions<never, never>): void {
  if (secretBytes(options.secret) < 32) {
    const message = "session secret must be at least 32 bytes";
    if (typeof options.secret !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  const previous = options.previousSecrets ?? [];
  if (!Array.isArray(previous) || previous.length > 4) {
    throw new Error("previousSecrets must be an array of at most 4 secrets");
  }
  for (const secret of previous) {
    if (secretBytes(secret) < 32) {
      throw new Error("each previous secret must be at least 32 bytes");
    }
  }
  if (new Set([options.secret, ...previous]).size !== previous.length + 1) {
    throw new Error("previousSecrets must not repeat the current secret or each other");
  }
}

function assertStore<Data>(store: SessionStore<Data>): void {
  try {
    assertSessionStore(store, "session manager store");
  } catch (error) {
    throw new TypeError((error as Error).message, { cause: error });
  }
}

function assertTtl(ttlSeconds: number | undefined): void {
  if (ttlSeconds === undefined) {
    return;
  }
  if (typeof ttlSeconds !== "number" || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    const message = "ttlSeconds must be a positive finite number";
    if (typeof ttlSeconds !== "number") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
}

function assertSameSite(sameSite: unknown = "Lax"): "Lax" | "Strict" {
  const value = sameSite;
  if (value !== "Lax" && value !== "Strict") {
    const message = 'sameSite must be "Lax" or "Strict"';
    if (typeof value !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  return value;
}
