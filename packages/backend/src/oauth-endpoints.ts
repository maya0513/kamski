import { raw } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { safeReturnPath } from "@kamski-js/core/internal";
import { randomToken, sha256Base64Url } from "./auth-state.ts";
import type { AuthStateStore } from "@kamski-js/stores";
import { defineEndpoint, type Endpoint } from "./endpoints/endpoint.ts";
import type { SessionManager } from "./session.ts";

export interface OAuthProvider {
  authorizationUrl: string;
  clientId: string;
  extraParams?: Record<string, string>;
  scopes?: readonly string[];
}

export interface OAuthExchange<Ctx> {
  code: string;
  codeVerifier: string;
  ctx: Readonly<Ctx>;
  nonce: string;
  redirectUri: string;
}

export interface OAuthState {
  codeVerifier: string;
  nonce: string;
  returnTo: string;
}

export interface OAuthEndpointsOptions<Ctx, Principal, SessionData> {
  authorizePath?: string;
  callbackPath?: string;
  cookieName?: string;
  defaultReturnTo?: string;
  exchange(exchange: OAuthExchange<Ctx>): Promise<Principal | null>;
  failurePath?: string;
  onFailure?(reason: string, ctx: Readonly<Ctx>): Promise<void> | void;
  provider: OAuthProvider;
  redirectUri: string | ((ctx: Readonly<Ctx>) => string);
  session(principal: Principal): SessionData;
  sessions: SessionManager<SessionData>;
  stateStore: AuthStateStore<OAuthState>;
  stateTtlSeconds?: number;
}

export interface OAuthEndpoints {
  authorize: Endpoint;
  callback: Endpoint;
}

function redirect(location: string, setCookies: readonly string[]): Response {
  const headers = new Headers({ "content-type": "text/plain; charset=utf-8", location });
  for (const cookie of setCookies) {
    headers.append("set-cookie", cookie);
  }
  return new Response(null, { headers, status: 302 });
}

function stateCookie(name: string, value: string, path: string, maxAge: number): string {
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax; Secure`;
}

function constantTimeEqual(a: string, b: string): boolean {
  let diff = a.length === b.length ? 0 : 1;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    diff += Math.abs((a.codePointAt(index) ?? 0) - (b.codePointAt(index) ?? 0));
  }
  return diff === 0;
}

function cookieValue(header: string | undefined, name: string): string | null {
  if (header === undefined) {
    return null;
  }
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      return rest.join("=");
    }
  }
  return null;
}

export function defineOAuthEndpoints<Ctx, Principal, SessionData>(
  options: OAuthEndpointsOptions<Ctx, Principal, SessionData>,
): OAuthEndpoints {
  const authorizePath = options.authorizePath ?? "/api/auth/oauth",
    callbackPath = options.callbackPath ?? "/api/auth/oauth/callback",
    cookieName = options.cookieName ?? "__Host-kamski_oauth_state",
    defaultReturnTo = options.defaultReturnTo ?? "/",
    failurePath = options.failurePath ?? "/login",
    stateTtlSeconds = options.stateTtlSeconds ?? 600;
  if (!Number.isInteger(stateTtlSeconds) || stateTtlSeconds < 60 || stateTtlSeconds > 3600) {
    throw new TypeError("oauth stateTtlSeconds must be an integer from 60 to 3600");
  }
  const redirectUriOf = (ctx: Readonly<Ctx>): string =>
    typeof options.redirectUri === "string" ? options.redirectUri : options.redirectUri(ctx);
  const fail = async (reason: string, ctx: Readonly<Ctx>): Promise<Response> => {
    await options.onFailure?.(reason, ctx);
    const separator = failurePath.includes("?") ? "&" : "?";
    return redirect(`${failurePath}${separator}error=oauth_failed`, [
      stateCookie(cookieName, "", callbackPath, 0),
    ]);
  };

  const authorize = defineEndpoint(
    {
      auth: "public" as const,
      input: { query: v.object({ returnTo: v.optional(v.string()) }) },
      method: "GET" as const,
      errors: {
        302: {
          description: "Redirect to the provider authorization URL.",
          headers: { location: "The provider authorization URL." },
          schema: raw("text/plain; charset=utf-8"),
        },
      },
      output: v.object({}),
      path: authorizePath,
    },
    async (input, ctx: Readonly<Ctx>): Promise<Response> => {
      const state = randomToken(),
        nonce = randomToken(),
        codeVerifier = randomToken(48),
        returnTo = safeReturnPath(input.query.returnTo, defaultReturnTo);
      await options.stateStore.put(state, { codeVerifier, nonce, returnTo }, stateTtlSeconds);
      const url = new URL(options.provider.authorizationUrl);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", options.provider.clientId);
      url.searchParams.set("redirect_uri", redirectUriOf(ctx));
      if (options.provider.scopes !== undefined && options.provider.scopes.length > 0) {
        url.searchParams.set("scope", options.provider.scopes.join(" "));
      }
      url.searchParams.set("state", state);
      url.searchParams.set("nonce", nonce);
      url.searchParams.set("code_challenge", await sha256Base64Url(codeVerifier));
      url.searchParams.set("code_challenge_method", "S256");
      for (const [key, value] of Object.entries(options.provider.extraParams ?? {})) {
        url.searchParams.set(key, value);
      }
      return redirect(url.toString(), [
        stateCookie(cookieName, state, callbackPath, stateTtlSeconds),
      ]);
    },
  );

  const callback = defineEndpoint(
    {
      auth: "public" as const,
      input: {
        headers: v.object({ cookie: v.optional(v.string()) }),
        query: v.object({
          code: v.optional(v.string()),
          error: v.optional(v.string()),
          state: v.optional(v.string()),
        }),
      },
      method: "GET" as const,
      errors: {
        302: {
          description: "Redirect to the return path or the failure path.",
          headers: { location: "The post-sign-in return path or the failure path." },
          schema: raw("text/plain; charset=utf-8"),
        },
      },
      output: v.object({}),
      path: callbackPath,
    },
    async (input, ctx: Readonly<Ctx>): Promise<Response> => {
      const presented = cookieValue(input.headers.cookie, cookieName),
        { state } = input.query;
      if (presented === null || state === undefined || !constantTimeEqual(presented, state)) {
        return fail("state_mismatch", ctx);
      }
      const stored = await options.stateStore.take(state);
      if (stored === null) {
        return fail("state_expired", ctx);
      }
      if (input.query.error !== undefined) {
        return fail(`provider_error:${input.query.error}`, ctx);
      }
      if (input.query.code === undefined || input.query.code === "") {
        return fail("missing_code", ctx);
      }
      const principal = await options
        .exchange({
          code: input.query.code,
          codeVerifier: stored.codeVerifier,
          ctx,
          nonce: stored.nonce,
          redirectUri: redirectUriOf(ctx),
        })
        .catch(() => null);
      if (principal === null) {
        return fail("exchange_failed", ctx);
      }
      const { csrfSetCookie, setCookie } = await options.sessions.createSession(
        options.session(principal),
      );
      return redirect(stored.returnTo, [
        setCookie,
        csrfSetCookie,
        stateCookie(cookieName, "", callbackPath, 0),
      ]);
    },
  );

  return { authorize, callback };
}
