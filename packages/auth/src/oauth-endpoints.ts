import {
  defineRequirement,
  type Endpoint,
  type InputSpec,
  type RateLimitDeclaration,
} from "@kamski-js/backend";
import { safeReturnPath } from "@kamski-js/core";
import { assertAuthStateStore, type AuthStateStore } from "@kamski-js/stores";
import { v, type Schema } from "@kamski-js/validation";
import {
  assertAuthStateTtl,
  base64UrlEncode,
  isRecord,
  randomToken,
  sha256Bytes,
} from "./auth-state.ts";
import { cookieHeaderValue, setCookieValue } from "./session-cookies.ts";
import { assertNoSingularRateLimit, defineAuthEndpoint } from "./rate-limit-options.ts";
import type { SessionManager } from "./session.ts";

export interface OAuthProvider {
  authorizationUrl: string;
  clientId: string;
  extraParams?: Record<string, string> | undefined;
  scopes?: readonly string[] | undefined;
}

export interface OAuthExchangeArgs<Ctx> {
  code: string;
  codeVerifier: string;
  ctx: Readonly<Ctx>;
  nonce: string;
  redirectUri: string;
}

export interface OAuthEndpointsOptions<Ctx, Principal, Data> {
  authorizePath?: string | undefined;
  callbackPath?: string | undefined;
  cookieName?: string | undefined;
  defaultReturnTo?: string | undefined;
  exchange(args: OAuthExchangeArgs<Ctx>): Promise<Principal | null> | Principal | null;
  failurePath?: string | undefined;
  onFailure?(reason: string, ctx: Readonly<Ctx>): Promise<void> | void;
  onSuccess?(principal: Principal, ctx: Readonly<Ctx>): Promise<void> | void;
  provider: OAuthProvider | ((ctx: Readonly<Ctx>) => OAuthProvider);
  rateLimits?: readonly RateLimitDeclaration<OAuthCallbackInputSpec, Ctx>[] | undefined;
  redirectUri: string | ((ctx: Readonly<Ctx>) => string);
  session(principal: Principal): Data;
  sessions: SessionManager<Data, Ctx, boolean>;
  stateStore: AuthStateStore<OAuthState>;
  stateTtlSeconds?: number | undefined;
}

export interface OAuthState {
  codeVerifier: string;
  nonce: string;
  returnTo: string;
}

export interface OAuthCallbackInputSpec extends InputSpec {
  query: Schema<{ code?: string; error?: string; state?: string }>;
}

function oauthCallbackQuery(): Schema<{ code?: string; error?: string; state?: string }> {
  return v.object({
    code: v.optional(v.string({ maxLength: 2048 })),
    error: v.optional(v.string({ maxLength: 256 })),
    state: v.optional(v.string({ maxLength: 512 })),
  });
}

const RESERVED_PARAMS = new Set([
  "client_id",
  "code_challenge",
  "code_challenge_method",
  "nonce",
  "redirect_uri",
  "response_type",
  "scope",
  "state",
]);

function parseProviderUrl(value: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error("oauth provider authorizationUrl must be an absolute URL");
  }
}

async function exchangeOrNull<Ctx, Principal, Data>(
  options: OAuthEndpointsOptions<Ctx, Principal, Data>,
  args: OAuthExchangeArgs<Ctx>,
): Promise<Principal | null> {
  try {
    return await options.exchange(args);
  } catch {
    return null;
  }
}

function assertProvider(provider: OAuthProvider): OAuthProvider {
  if (!isRecord(provider) || typeof provider.clientId !== "string" || provider.clientId === "") {
    throw new Error("oauth provider must declare a non-empty clientId");
  }
  const url = parseProviderUrl(provider.authorizationUrl);
  const local =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("oauth provider authorizationUrl must use https");
  }
  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    throw new Error("oauth provider authorizationUrl must not carry credentials or a fragment");
  }
  for (const name of Object.keys(provider.extraParams ?? {})) {
    if (RESERVED_PARAMS.has(name)) {
      throw new Error(`oauth provider extraParams must not declare the reserved parameter ${name}`);
    }
  }
  return provider;
}

function redirectResponse(location: string, cookies: readonly string[]): Response {
  const response = new Response("", {
    headers: { "content-type": "application/json", location },
    status: 302,
  });
  for (const cookie of cookies) {
    response.headers.append("set-cookie", cookie);
  }
  return response;
}

const redirectErrors = {
  302: {
    description: "Redirect",
    headers: {
      location: { description: "The redirect target.", required: true },
    },
    schema: v.null(),
  },
};

function authorizationLocation(
  provider: OAuthProvider,
  redirectUri: string,
  state: string,
  nonce: string,
  challenge: string,
): string {
  const location = new URL(provider.authorizationUrl);
  location.searchParams.set("response_type", "code");
  location.searchParams.set("client_id", provider.clientId);
  location.searchParams.set("redirect_uri", redirectUri);
  if (provider.scopes !== undefined && provider.scopes.length > 0) {
    location.searchParams.set("scope", provider.scopes.join(" "));
  }
  location.searchParams.set("state", state);
  location.searchParams.set("nonce", nonce);
  location.searchParams.set("code_challenge", challenge);
  location.searchParams.set("code_challenge_method", "S256");
  for (const [name, value] of Object.entries(provider.extraParams ?? {})) {
    location.searchParams.set(name, value);
  }
  return location.toString();
}

export function defineOAuthEndpoints<Ctx, Principal, Data>(
  options: OAuthEndpointsOptions<Ctx, Principal, Data>,
): { authorize: Endpoint; callback: Endpoint } {
  assertNoSingularRateLimit("oauth endpoints", options);
  const stateStore = assertAuthStateStore<OAuthState>(
      options.stateStore,
      "oauth endpoints stateStore",
    ),
    stateTtlSeconds = options.stateTtlSeconds ?? 600;
  assertAuthStateTtl("stateTtlSeconds", stateTtlSeconds);
  if (typeof options.provider !== "function") {
    assertProvider(options.provider);
  }
  const authorizePath = options.authorizePath ?? "/api/auth/oauth",
    callbackPath = options.callbackPath ?? "/api/auth/oauth/callback",
    cookieName = options.cookieName ?? "__Host-kamski_oauth_state",
    cookiePath = cookieName.startsWith("__Host-") ? "/" : callbackPath,
    defaultReturnTo = options.defaultReturnTo ?? "/",
    failurePath = options.failurePath ?? "/login",
    stateCookie = (value: string, maxAgeSeconds: number): string =>
      setCookieValue(cookieName, value, {
        httpOnly: true,
        maxAgeSeconds,
        sameSite: "Lax",
        secure: true,
      }).replace("Path=/", `Path=${cookiePath}`),
    resolveRedirectUri = (ctx: Readonly<Ctx>): string =>
      typeof options.redirectUri === "function" ? options.redirectUri(ctx) : options.redirectUri,
    failureLocation = (): string =>
      `${failurePath}${failurePath.includes("?") ? "&" : "?"}error=oauth_failed`;

  const authorize = defineAuthEndpoint(
    {
      auth: "public",
      errors: redirectErrors,
      input: {
        query: v.object({ returnTo: v.optional(v.string({ maxLength: 2048 })) }),
      },
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: authorizePath,
    },
    async (input: { query: { returnTo?: string } }, ctx: Readonly<Ctx>) => {
      const provider = assertProvider(
          typeof options.provider === "function" ? options.provider(ctx) : options.provider,
        ),
        state = randomToken(),
        nonce = randomToken(),
        codeVerifier = randomToken(),
        challenge = base64UrlEncode(await sha256Bytes(new TextEncoder().encode(codeVerifier)));
      await stateStore.put(
        state,
        {
          codeVerifier,
          nonce,
          returnTo: safeReturnPath(input.query.returnTo, defaultReturnTo),
        },
        stateTtlSeconds,
      );
      return redirectResponse(
        authorizationLocation(provider, resolveRedirectUri(ctx), state, nonce, challenge),
        [stateCookie(state, stateTtlSeconds)],
      );
    },
  );

  const stateRequirement = defineRequirement<
    { cookieState: string | undefined; request: Request },
    Ctx
  >("oauth-state", async (request) => {
    const cookieHeader = request.headers.get("cookie");
    return {
      ok: true,
      value: {
        cookieState:
          cookieHeader === null ? undefined : cookieHeaderValue(cookieHeader, cookieName),
        request,
      },
    };
  });
  const callback = defineAuthEndpoint(
    {
      auth: { requires: [stateRequirement] },
      errors: redirectErrors,
      input: { query: oauthCallbackQuery() },
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: callbackPath,
      rateLimits: options.rateLimits,
    },
    async (
      input: { query: { code?: string; error?: string; state?: string } },
      ctx: Readonly<Ctx>,
      [{ cookieState, request }]: [{ cookieState: string | undefined; request: Request }],
    ) => {
      const fail = async (reason: string): Promise<Response> => {
        await options.onFailure?.(reason, ctx);
        return redirectResponse(failureLocation(), [stateCookie("", 0)]);
      };
      if (
        cookieState === undefined ||
        input.query.state === undefined ||
        cookieState !== input.query.state
      ) {
        return fail("state_mismatch");
      }
      const stored = await stateStore.take(input.query.state);
      if (stored === null) {
        return fail("state_mismatch");
      }
      if (input.query.error !== undefined) {
        return fail(`provider_error:${input.query.error}`);
      }
      if (input.query.code === undefined || input.query.code === "") {
        return fail("missing_code");
      }
      const principal = await exchangeOrNull(options, {
        code: input.query.code,
        codeVerifier: stored.codeVerifier,
        ctx,
        nonce: stored.nonce,
        redirectUri: resolveRedirectUri(ctx),
      });
      if (principal === null) {
        return fail("exchange_failed");
      }
      const presented = await options.sessions.destroyPresentedSession(request),
        created = await options.sessions.createSession(options.session(principal));
      await options.onSuccess?.(principal, ctx);
      return redirectResponse(stored.returnTo, [
        ...(presented === null ? [] : [presented.setCookie, presented.csrfSetCookie]),
        created.setCookie,
        created.csrfSetCookie,
        stateCookie("", 0),
      ]);
    },
  );

  return { authorize, callback };
}
