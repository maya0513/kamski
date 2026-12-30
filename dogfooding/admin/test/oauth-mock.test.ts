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
import { call, makeApp, type TestApp } from "./test-helpers.ts";

function makeEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
    ADMIN_EMAIL: undefined,
    DEMO_ADMIN_PASSWORD: undefined,
    DEMO_MEMBER_PASSWORD: undefined,
    DEMO_VIEWER_PASSWORD: undefined,
    NODE_ENV: undefined,
    APP_ENV: "development",
    LOG_LEVEL: "info",
    OAUTH_AUTHORIZATION_URL: undefined,
    OAUTH_CLIENT_ID: undefined,
    OAUTH_CLIENT_SECRET: undefined,
    OAUTH_TOKEN_URL: undefined,
    OAUTH_USERINFO_URL: undefined,
    PASSKEY_RP_ID: undefined,
    SESSION_SECRET: "test-session-secret",
    SESSION_SECRET_PREVIOUS: undefined,
    STORE_ENCRYPTION_SECRET: "test-store-secret",
    STORE_ENCRYPTION_SECRET_PREVIOUS: undefined,
    ...overrides,
  };
}

const configuredEnv = makeEnv({
  OAUTH_AUTHORIZATION_URL: "https://idp.example/authorize",
  OAUTH_CLIENT_ID: "console-client",
  OAUTH_CLIENT_SECRET: "console-secret",
  OAUTH_TOKEN_URL: "https://idp.example/token",
  OAUTH_USERINFO_URL: "https://idp.example/userinfo",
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
    expect(mockOAuthSettings("http://localhost:5173")).toEqual({
      authorizationUrl: "http://localhost:5173/api/auth/mock/authorize",
      clientId: "admin-console",
      clientSecret: "mock-client-secret",
      tokenUrl: "http://localhost:5173/api/auth/mock/token",
      userinfoUrl: "http://localhost:5173/api/auth/mock/userinfo",
    });
    expect(oauthProviderFor(makeEnv(), "http://localhost:5173")).toEqual({
      authorizationUrl: "http://localhost:5173/api/auth/mock/authorize",
      clientId: "admin-console",
      scopes: ["openid", "profile", "email"],
    });
    expect(oauthProviderFor(configuredEnv, "https://console.example")).toEqual({
      authorizationUrl: "https://idp.example/authorize",
      clientId: "console-client",
      scopes: ["openid", "profile", "email"],
    });
    expect(oauthRedirectUri("https://console.example")).toBe(
      "https://console.example/api/auth/oauth/callback",
    );
    expect(() => oauthRedirectUri(undefined)).toThrow("without a site");
  });

  it("refuses oauth in production without a configured provider", async () => {
    const production = makeEnv({ APP_ENV: "production" });
    expect(() => oauthProviderFor(production, "https://console.example")).toThrow(
      "OAuth sign-in is not configured",
    );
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
    const env = {
      OAUTH_AUTHORIZATION_URL: "https://idp.example/authorize",
      OAUTH_CLIENT_ID: "console-client",
      OAUTH_CLIENT_SECRET: "console-secret",
      OAUTH_TOKEN_URL: "https://idp.example/token",
      OAUTH_USERINFO_URL: "https://idp.example/userinfo",
    };
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return url.endsWith("/token")
        ? Response.json({ access_token: "token-1", token_type: "Bearer" })
        : Response.json({ email: "member@console.example", email_verified: true });
    });
    vi.resetModules();
    const fresh = await import("./test-helpers.ts");
    const app = fresh.makeApp(env);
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
    vi.resetModules();
    const fresh = await import("./test-helpers.ts");
    const app = fresh.makeApp({ APP_ENV: "production" });
    const response = await call(app, "GET", "/api/auth/mock/authorize");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});
