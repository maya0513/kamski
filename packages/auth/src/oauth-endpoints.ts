import { raw } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { safeReturnPath } from "@kamski-js/core/internal";
import { assertAuthStateTtl, randomToken, sha256Base64Url } from "./auth-state.ts";
import type { AuthStateStore } from "@kamski-js/stores";
import {
  defineEndpoint,
  type Endpoint,
  type InputOf,
  type RateLimitDeclaration,
} from "@kamski-js/backend";
import { assertRateLimitsOption } from "./rate-limit-options.ts";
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

const oauthCallbackInput = {
  headers: v.object({ cookie: v.optional(v.string()) }),
  query: v.object({
    code: v.optional(v.string()),
    error: v.optional(v.string()),
    state: v.optional(v.string()),
  }),
};

export type OAuthCallbackInputSpec = typeof oauthCallbackInput;

export interface OAuthEndpointsOptions<Ctx, Principal, SessionData> {
  authorizePath?: string;
  callbackPath?: string;
  cookieName?: string;
  defaultReturnTo?: string;
  exchange(exchange: OAuthExchange<Ctx>): Promise<Principal | null>;
  failurePath?: string;
  onFailure?(reason: string, ctx: Readonly<Ctx>): Promise<void> | void;
  provider: OAuthProvider | ((ctx: Readonly<Ctx>) => OAuthProvider);
  rateLimits?: readonly RateLimitDeclaration<OAuthCallbackInputSpec, Ctx>[] | undefined;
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
  const cookiePath = name.startsWith("__Host-") ? "/" : path;
  return `${name}=${value}; Path=${cookiePath}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax; Secure`;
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
  let found: string | null = null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      if (found !== null) {
        return null;
      }
      found = rest.join("=");
    }
  }
  return found;
}

const RESERVED_EXTRA_PARAMS: ReadonlySet<string> = new Set([
  "client_id",
  "code_challenge",
  "code_challenge_method",
  "nonce",
  "redirect_uri",
  "response_type",
  "scope",
  "state",
]);

function providerUrl(provider: OAuthProvider): URL {
  try {
    return new URL(provider.authorizationUrl);
  } catch {
    throw new TypeError("oauth provider authorizationUrl must be an absolute URL");
  }
}

function assertProvider(provider: OAuthProvider): void {
  const url = providerUrl(provider);
  const loopback =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new TypeError(
      "oauth provider authorizationUrl must use https, or http on a loopback host",
    );
  }
  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    throw new TypeError("oauth provider authorizationUrl must not carry credentials or a fragment");
  }
  for (const key of Object.keys(provider.extraParams ?? {})) {
    if (RESERVED_EXTRA_PARAMS.has(key)) {
      throw new TypeError(`oauth provider extraParams must not set the reserved parameter ${key}`);
    }
  }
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
  assertRateLimitsOption(options, "oauth endpoints");
  assertAuthStateTtl("oauth stateTtlSeconds", stateTtlSeconds);
  if (typeof options.provider !== "function") {
    assertProvider(options.provider);
  }
  const providerOf = (ctx: Readonly<Ctx>): OAuthProvider => {
    const provider =
      typeof options.provider === "function" ? options.provider(ctx) : options.provider;
    assertProvider(provider);
    return provider;
  };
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
      const provider = providerOf(ctx),
        state = randomToken(),
        nonce = randomToken(),
        codeVerifier = randomToken(48),
        returnTo = safeReturnPath(input.query.returnTo, defaultReturnTo);
      await options.stateStore.put(state, { codeVerifier, nonce, returnTo }, stateTtlSeconds);
      const url = new URL(provider.authorizationUrl);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", provider.clientId);
      url.searchParams.set("redirect_uri", redirectUriOf(ctx));
      if (provider.scopes !== undefined && provider.scopes.length > 0) {
        url.searchParams.set("scope", provider.scopes.join(" "));
      }
      url.searchParams.set("state", state);
      url.searchParams.set("nonce", nonce);
      url.searchParams.set("code_challenge", await sha256Base64Url(codeVerifier));
      url.searchParams.set("code_challenge_method", "S256");
      for (const [key, value] of Object.entries(provider.extraParams ?? {})) {
        url.searchParams.set(key, value);
      }
      return redirect(url.toString(), [
        stateCookie(cookieName, state, callbackPath, stateTtlSeconds),
      ]);
    },
  );

  const callbackDeclaration = {
      auth: "public" as const,
      input: oauthCallbackInput,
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
    callbackHandler = async (
      input: InputOf<OAuthCallbackInputSpec>,
      ctx: Readonly<Ctx>,
    ): Promise<Response> => {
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
    callback =
      options.rateLimits === undefined
        ? defineEndpoint(callbackDeclaration, callbackHandler)
        : defineEndpoint(
            { ...callbackDeclaration, rateLimits: options.rateLimits },
            callbackHandler,
          );

  return { authorize, callback };
}
