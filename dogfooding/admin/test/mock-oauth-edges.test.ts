import { describe, expect, it } from "vitest";
import { mockOAuthSettings, oauthSettings } from "../server/auth-config.ts";
import type { AppEnv } from "../server/env.ts";
import { createMockOAuthState, mockOAuthFetch } from "../server/mock-oauth-provider.ts";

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
    SESSION_SECRET: "test-session-secret-0123456789abcdef",
    SESSION_SECRET_PREVIOUS: undefined,
    STORE_ENCRYPTION_SECRET: "test-store-secret-0123456789abcdef",
    STORE_ENCRYPTION_SECRET_PREVIOUS: undefined,
    ...overrides,
  };
}

describe("oauth provider configuration", () => {
  it("names every missing variable when only a prefix is configured", () => {
    const prefixes: Partial<AppEnv>[] = [
      { OAUTH_AUTHORIZATION_URL: "https://idp.example/authorize" },
      {
        OAUTH_AUTHORIZATION_URL: "https://idp.example/authorize",
        OAUTH_CLIENT_ID: "console-client",
      },
      {
        OAUTH_AUTHORIZATION_URL: "https://idp.example/authorize",
        OAUTH_CLIENT_ID: "console-client",
        OAUTH_CLIENT_SECRET: "console-secret",
      },
      {
        OAUTH_AUTHORIZATION_URL: "https://idp.example/authorize",
        OAUTH_CLIENT_ID: "console-client",
        OAUTH_CLIENT_SECRET: "console-secret",
        OAUTH_TOKEN_URL: "https://idp.example/token",
      },
    ];
    const firstMissing = [
      "OAUTH_CLIENT_ID",
      "OAUTH_CLIENT_SECRET",
      "OAUTH_TOKEN_URL",
      "OAUTH_USERINFO_URL",
    ];
    for (const [index, prefix] of prefixes.entries()) {
      expect(() => oauthSettings(makeEnv(prefix))).toThrow(firstMissing[index]);
    }
  });
});

describe("mock oauth token and userinfo edges", () => {
  it("rejects token requests with missing fields", async () => {
    const settings = mockOAuthSettings("http://localhost:5173");
    const state = createMockOAuthState();
    const fetchImpl = mockOAuthFetch(state, settings);
    const noBody = await fetchImpl(settings.tokenUrl, { method: "POST" });
    expect(noBody.status).toBe(400);
    expect(await noBody.json()).toEqual({ error: "unsupported_grant_type" });
    const tokenRequest = (body: Record<string, string>) => ({
      body: new URLSearchParams(body),
      method: "POST",
    });
    const base = {
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      grant_type: "authorization_code",
      redirect_uri: "http://localhost:5173/api/auth/oauth/callback",
    };
    const noCode = await fetchImpl(settings.tokenUrl, tokenRequest(base));
    expect(noCode.status).toBe(400);
    expect(await noCode.json()).toEqual({ error: "invalid_grant" });
    state.codes.set("issued-code", {
      challenge: "challenge",
      email: "admin@console.example",
      expiresAt: Date.now() + 60_000,
      name: "Alex Morgan",
      redirectUri: base.redirect_uri,
      userId: "u-admin",
    });
    const noVerifier = await fetchImpl(
      settings.tokenUrl,
      tokenRequest({ ...base, code: "issued-code" }),
    );
    expect(noVerifier.status).toBe(400);
    expect(await noVerifier.json()).toEqual({ error: "invalid_grant" });
  });

  it("rejects userinfo requests without a bearer token", async () => {
    const settings = mockOAuthSettings("http://localhost:5173");
    const fetchImpl = mockOAuthFetch(createMockOAuthState(), settings);
    const noHeader = await fetchImpl(settings.userinfoUrl);
    expect(noHeader.status).toBe(401);
    expect(await noHeader.json()).toEqual({ error: "invalid_token" });
    const wrongScheme = await fetchImpl(settings.userinfoUrl, {
      headers: { authorization: "Token abc" },
    });
    expect(wrongScheme.status).toBe(401);
    expect(await wrongScheme.json()).toEqual({ error: "invalid_token" });
  });
});
