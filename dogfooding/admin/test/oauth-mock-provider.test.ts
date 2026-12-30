import { describe, expect, it } from "vitest";
import { exchangeOAuthCode, mockOAuthSettings } from "../server/auth-config.ts";
import { users } from "../server/data.ts";
import type { AppEnv } from "../server/env.ts";
import {
  authorizeMockOAuth,
  createMockOAuthState,
  mockOAuthFetch,
} from "../server/mock-oauth-provider.ts";
import { call, makeApp } from "./test-helpers.ts";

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

async function startOAuth(app: ReturnType<typeof makeApp>): Promise<URL> {
  const start = await call(app, "GET", "/api/auth/oauth");
  expect(start.status).toBe(302);
  return new URL(start.headers.get("location") as string);
}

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
    const settings = mockOAuthSettings("http://localhost:5173");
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
      { mockState: state, site: "http://localhost:5173" },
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
    const settings = mockOAuthSettings("http://localhost:5173");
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
    const result = await exchangeOAuthCode(
      makeEnv(),
      users,
      {
        code: "never-issued",
        codeVerifier: "verifier",
        redirectUri,
      },
      { site: "http://localhost:5173" },
    );
    expect(result).toEqual({ detail: "token endpoint answered 400", user: null });
  });
});
