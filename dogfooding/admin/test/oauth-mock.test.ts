import { afterEach, describe, expect, it, vi } from "vitest";
import {
  exchangeOAuthCode,
  mockOAuthSettings,
  oauthMode,
  oauthProviderFor,
  oauthRedirectUri,
  oauthSettings,
} from "../server/auth-config.ts";
import { users } from "../server/data.ts";
import type { AppEnv } from "../server/env.ts";
import {
  authorizeMockOAuth,
  createMockOAuthState,
  mockOAuthFetch,
} from "../server/mock-oauth-provider.ts";
import { call, makeApp, type TestApp } from "./test-helpers.ts";

function makeEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
    ADMIN_EMAIL: undefined,
    APP_ENV: "development",
    LOG_LEVEL: "info",
    OAUTH_AUTHORIZATION_URL: undefined,
    OAUTH_CLIENT_ID: undefined,
    OAUTH_CLIENT_SECRET: undefined,
    OAUTH_TOKEN_URL: undefined,
    OAUTH_USERINFO_URL: undefined,
    ORIGIN: "http://localhost:5173",
    PASSKEY_RP_ID: undefined,
    SESSION_SECRET: "test-session-secret",
    STORE_ENCRYPTION_SECRET: "test-store-secret",
    ...overrides,
  };
}

const configuredEnv = makeEnv({
  OAUTH_AUTHORIZATION_URL: "https://idp.example/authorize",
  OAUTH_CLIENT_ID: "console-client",
  OAUTH_CLIENT_SECRET: "console-secret",
  OAUTH_TOKEN_URL: "https://idp.example/token",
  OAUTH_USERINFO_URL: "https://idp.example/userinfo",
  ORIGIN: "https://console.example",
});

async function startOAuth(app: TestApp, returnTo?: string): Promise<URL> {
  const path =
      returnTo === undefined
        ? "/api/auth/oauth"
        : `/api/auth/oauth?returnTo=${encodeURIComponent(returnTo)}`,
    start = await call(app, "GET", path);
  expect(start.status).toBe(302);
  return new URL(start.headers.get("location") as string);
}

async function followMockAuthorize(app: TestApp, authorizeUrl: URL): Promise<URL> {
  const response = await call(app, "GET", `${authorizeUrl.pathname}${authorizeUrl.search}`);
  expect(response.status).toBe(302);
  return new URL(response.headers.get("location") as string);
}

describe("oauth mode and provider selection", () => {
  it("uses the mock provider in development and the configured provider when set", () => {
    expect(oauthMode(makeEnv())).toBe("mock");
    expect(oauthMode(configuredEnv)).toBe("provider");
    expect(oauthMode(makeEnv({ APP_ENV: "production" }))).toBe("unavailable");
    expect(oauthSettings(makeEnv())).toBeNull();
    expect(() => oauthSettings(makeEnv({ OAUTH_CLIENT_ID: "only-id" }))).toThrow(
      "OAUTH_AUTHORIZATION_URL",
    );
    expect(mockOAuthSettings(makeEnv())).toEqual({
      authorizationUrl: "http://localhost:5173/api/auth/mock/authorize",
      clientId: "admin-console",
      clientSecret: "mock-client-secret",
      tokenUrl: "http://localhost:5173/api/auth/mock/token",
      userinfoUrl: "http://localhost:5173/api/auth/mock/userinfo",
    });
    expect(oauthProviderFor(makeEnv())).toEqual({
      authorizationUrl: "http://localhost:5173/api/auth/mock/authorize",
      clientId: "admin-console",
      scopes: ["openid", "profile", "email"],
    });
    expect(oauthProviderFor(configuredEnv)).toEqual({
      authorizationUrl: "https://idp.example/authorize",
      clientId: "console-client",
      scopes: ["openid", "profile", "email"],
    });
    expect(oauthRedirectUri(configuredEnv)).toBe("https://console.example/api/auth/oauth/callback");
  });

  it("refuses oauth in production without a configured provider", async () => {
    const production = makeEnv({ APP_ENV: "production" });
    expect(() => oauthProviderFor(production)).toThrow("OAuth sign-in is not configured");
    const result = await exchangeOAuthCode(production, users, {
      code: "any-code",
      codeVerifier: "verifier",
      redirectUri: "https://console.example/api/auth/oauth/callback",
    });
    expect(result).toEqual({ detail: "oauth provider is not configured", user: null });
  });
});

describe("mock oauth flow", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("signs in as the admin through authorize, callback, token, and userinfo", async () => {
    const app = makeApp();
    const authorizeUrl = await startOAuth(app, "/admin");
    expect(authorizeUrl.origin).toBe("http://localhost:5173");
    expect(authorizeUrl.pathname).toBe("/api/auth/mock/authorize");
    expect(authorizeUrl.searchParams.get("client_id")).toBe("admin-console");
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe(
      "http://localhost:5173/api/auth/oauth/callback",
    );
    expect(authorizeUrl.searchParams.get("scope")).toContain("email");
    const callbackUrl = await followMockAuthorize(app, authorizeUrl);
    expect(callbackUrl.pathname).toBe("/api/auth/oauth/callback");
    expect(callbackUrl.searchParams.get("code")).toBeTruthy();
    expect(callbackUrl.searchParams.get("state")).toBe(authorizeUrl.searchParams.get("state"));
    const callback = await call(app, "GET", `${callbackUrl.pathname}${callbackUrl.search}`, {
      clientIp: "203.0.113.1",
    });
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/admin");
    expect(callback.headers.getSetCookie().length).toBeGreaterThanOrEqual(2);
    const success = app.ctx.auditLog.find((entry) => entry.action === "oauth.success");
    expect(success?.detail).toBe("admin@console.example");
    const me = await call(app, "GET", "/api/me");
    expect(me.status).toBe(200);
    expect(((await me.json()) as { id: string }).id).toBe("u-admin");
  });

  it("rejects a replayed authorization code", async () => {
    const app = makeApp();
    const first = await followMockAuthorize(app, await startOAuth(app));
    const code = first.searchParams.get("code") as string;
    const signedIn = await call(app, "GET", `${first.pathname}${first.search}`, {
      clientIp: "203.0.113.2",
    });
    expect(signedIn.headers.get("location")).toBe("/");
    const second = await followMockAuthorize(app, await startOAuth(app));
    const replay = await call(
      app,
      "GET",
      `/api/auth/oauth/callback?code=${code}&state=${second.searchParams.get("state")}`,
      { clientIp: "203.0.113.2" },
    );
    expect(replay.headers.get("location")).toContain("error=oauth_failed");
    const failures = app.ctx.auditLog.filter((entry) => entry.action === "oauth.failure");
    expect(failures.map((entry) => entry.detail)).toContain("token endpoint answered 400");
  });

  it("records state mismatches through onFailure", async () => {
    const app = makeApp();
    const callback = await call(app, "GET", "/api/auth/oauth/callback?code=x&state=x", {
      clientIp: "203.0.113.3",
    });
    expect(callback.headers.get("location")).toContain("error=oauth_failed");
    expect(app.ctx.auditLog.map((entry) => entry.detail)).toContain("state_mismatch");
  });

  it("rate limits the callback by client ip", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await call(app, "GET", "/api/auth/oauth/callback?code=x&state=y", {
        clientIp: "203.0.113.9",
      });
      expect(response.status).toBe(302);
    }
    const blocked = await call(app, "GET", "/api/auth/oauth/callback?code=x&state=y", {
      clientIp: "203.0.113.9",
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    const other = await call(app, "GET", "/api/auth/oauth/callback?code=x&state=y", {
      clientIp: "203.0.113.10",
    });
    expect(other.status).toBe(302);
  });

  it("signs in through a configured provider with a stubbed fetch", async () => {
    vi.stubEnv("OAUTH_AUTHORIZATION_URL", "https://idp.example/authorize");
    vi.stubEnv("OAUTH_CLIENT_ID", "console-client");
    vi.stubEnv("OAUTH_CLIENT_SECRET", "console-secret");
    vi.stubEnv("OAUTH_TOKEN_URL", "https://idp.example/token");
    vi.stubEnv("OAUTH_USERINFO_URL", "https://idp.example/userinfo");
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return url.endsWith("/token")
        ? Response.json({ access_token: "token-1", token_type: "Bearer" })
        : Response.json({ email: "member@console.example", email_verified: true });
    });
    vi.resetModules();
    const fresh = await import("./test-helpers.ts");
    const app = fresh.makeApp();
    const authorizeUrl = await startOAuth(app, "/account");
    expect(authorizeUrl.origin).toBe("https://idp.example");
    const callback = await call(
      app,
      "GET",
      `/api/auth/oauth/callback?code=auth-code&state=${authorizeUrl.searchParams.get("state")}`,
      { clientIp: "203.0.113.4" },
    );
    expect(callback.headers.get("location")).toBe("/account");
    expect(calls).toEqual(["https://idp.example/token", "https://idp.example/userinfo"]);
    const me = await call(app, "GET", "/api/me");
    expect(((await me.json()) as { id: string }).id).toBe("u-member");
    const mockAuthorize = await call(app, "GET", "/api/auth/mock/authorize");
    expect(mockAuthorize.status).toBe(404);
  });

  it("hides the mock authorize endpoint in production", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.resetModules();
    const fresh = await import("./test-helpers.ts");
    const app = fresh.makeApp();
    const response = await call(app, "GET", "/api/auth/mock/authorize");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("mock oauth provider", () => {
  const redirectUri = "http://localhost:5173/api/auth/oauth/callback";
  const validQuery = {
    client_id: "admin-console",
    code_challenge: "challenge-1",
    code_challenge_method: "S256",
    redirect_uri: redirectUri,
    response_type: "code",
    state: "state-1",
  };

  it("validates the authorization request against the mock registration", () => {
    const state = createMockOAuthState();
    const cases: [Partial<typeof validQuery>, string][] = [
      [{ response_type: "token" }, "response_type must be code"],
      [{ client_id: "other" }, "client_id must be admin-console"],
      [{ redirect_uri: "https://evil.example/cb" }, `redirect_uri must be ${redirectUri}`],
      [{ state: "" }, "state is required"],
      [{ code_challenge: "" }, "code_challenge is required"],
      [{ code_challenge_method: "plain" }, "code_challenge_method must be S256"],
    ];
    for (const [patch, detail] of cases) {
      expect(authorizeMockOAuth(state, users, redirectUri, { ...validQuery, ...patch })).toEqual({
        detail,
        status: 400,
      });
    }
    expect(
      authorizeMockOAuth(
        state,
        users.filter((user) => user.role !== "admin"),
        redirectUri,
        validQuery,
      ),
    ).toEqual({ detail: "mock provider has no admin user to sign in as", status: 500 });
    const issued = authorizeMockOAuth(state, users, redirectUri, validQuery);
    expect(issued.status).toBe(302);
    if (issued.status === 302) {
      const location = new URL(issued.location);
      expect(location.searchParams.get("state")).toBe("state-1");
      expect(location.searchParams.get("code")).toBeTruthy();
    }
  });

  it("answers invalid authorize requests and a missing admin through the endpoint", async () => {
    const app = makeApp();
    const invalid = await call(app, "GET", "/api/auth/mock/authorize?response_type=token");
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      detail: "response_type must be code",
      error: "invalid_request",
    });
    app.ctx.users = app.ctx.users.filter((user) => user.role !== "admin");
    const authorizeUrl = await startOAuth(app);
    const missing = await call(app, "GET", `${authorizeUrl.pathname}${authorizeUrl.search}`);
    expect(missing.status).toBe(500);
    expect(((await missing.json()) as { error: string }).error).toBe("server_error");
  });

  it("exchanges a code only with the matching PKCE verifier and client", async () => {
    const env = makeEnv();
    const settings = mockOAuthSettings(env);
    const state = createMockOAuthState();
    const verifier = "pkce-verifier-1";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/u, "");
    const issued = authorizeMockOAuth(state, users, redirectUri, {
      ...validQuery,
      code_challenge: challenge,
    });
    if (issued.status !== 302) {
      throw new Error("expected the mock provider to issue a code");
    }
    const code = new URL(issued.location).searchParams.get("code") as string;
    const fetchImpl = mockOAuthFetch(state, settings);
    const tokenRequest = (body: Record<string, string>) => ({
      body: new URLSearchParams(body),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
    });
    const base = {
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    };
    expect(
      (await fetchImpl(settings.tokenUrl, tokenRequest({ ...base, grant_type: "x" }))).status,
    ).toBe(400);
    expect(
      (await fetchImpl(settings.tokenUrl, tokenRequest({ ...base, client_secret: "wrong" })))
        .status,
    ).toBe(401);
    const result = await exchangeOAuthCode(
      env,
      users,
      { code, codeVerifier: verifier, redirectUri },
      { mockState: state },
    );
    expect(result.user?.id).toBe("u-admin");
    expect(result.detail).toBe("admin@console.example");
    const second = authorizeMockOAuth(state, users, redirectUri, {
      ...validQuery,
      code_challenge: challenge,
    });
    if (second.status !== 302) {
      throw new Error("expected the mock provider to issue a second code");
    }
    const secondCode = new URL(second.location).searchParams.get("code") as string;
    expect(
      (
        await fetchImpl(
          settings.tokenUrl,
          tokenRequest({ ...base, code: secondCode, redirect_uri: "https://x.example" }),
        )
      ).status,
    ).toBe(400);
  });

  it("rejects unknown, expired, and mismatched codes and tokens", async () => {
    const settings = mockOAuthSettings(makeEnv());
    const state = createMockOAuthState();
    const fetchImpl = mockOAuthFetch(state, settings);
    const tokenRequest = (body: Record<string, string>) => ({
      body: new URLSearchParams(body),
      method: "POST",
    });
    const base = {
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      code: "unknown-code",
      code_verifier: "verifier",
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    };
    expect((await fetchImpl(settings.tokenUrl, tokenRequest(base))).status).toBe(400);
    state.codes.set("expired-code", {
      challenge: "challenge",
      email: "admin@console.example",
      expiresAt: Date.now() - 1,
      name: "Alex Morgan",
      redirectUri,
      userId: "u-admin",
    });
    expect(
      (await fetchImpl(settings.tokenUrl, tokenRequest({ ...base, code: "expired-code" }))).status,
    ).toBe(400);
    state.codes.set("mismatched-code", {
      challenge: "not-the-verifier-hash",
      email: "admin@console.example",
      expiresAt: Date.now() + 60_000,
      name: "Alex Morgan",
      redirectUri,
      userId: "u-admin",
    });
    expect(
      (await fetchImpl(settings.tokenUrl, tokenRequest({ ...base, code: "mismatched-code" })))
        .status,
    ).toBe(400);
    expect(
      (await fetchImpl(settings.userinfoUrl, { headers: { authorization: "Bearer nope" } })).status,
    ).toBe(401);
    state.tokens.set("expired-token", {
      email: "admin@console.example",
      expiresAt: Date.now() - 1,
      name: "Alex Morgan",
      userId: "u-admin",
    });
    expect(
      (
        await fetchImpl(settings.userinfoUrl, {
          headers: { authorization: "Bearer expired-token" },
        })
      ).status,
    ).toBe(401);
    expect((await fetchImpl("https://idp.example/other")).status).toBe(404);
    expect((await fetchImpl(settings.tokenUrl, { method: "GET" })).status).toBe(404);
    expect((await fetchImpl(settings.userinfoUrl, { method: "POST" })).status).toBe(404);
  });

  it("fails the exchange when the code was not issued by the shared mock state", async () => {
    const result = await exchangeOAuthCode(makeEnv(), users, {
      code: "never-issued",
      codeVerifier: "verifier",
      redirectUri,
    });
    expect(result).toEqual({ detail: "token endpoint answered 400", user: null });
  });
});
