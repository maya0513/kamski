import { describe, expect, it } from "vitest";
import { exchangeOAuthCode, passkeyPolicyFor, type FetchLike } from "../server/auth-config.ts";
import { users } from "../server/data.ts";
import type { AppEnv } from "../server/env.ts";
import { assertionResponse, makeAuthenticator, registrationResponse } from "./passkey-helpers.ts";
import { call, logIn, makeApp } from "./test-helpers.ts";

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
});

describe("oauth provider exchange", () => {
  function recordingFetch(handler: (url: string, init?: RequestInit) => Promise<Response>) {
    const calls: { init: RequestInit | undefined; url: string }[] = [],
      fetchImpl: FetchLike = async (url, init) => {
        calls.push({ init, url });
        return handler(url, init);
      };
    return { calls, fetchImpl };
  }

  const input = {
    code: "auth-code",
    codeVerifier: "pkce-verifier",
    redirectUri: "https://console.example/api/auth/oauth/callback",
  };

  it("exchanges the code with PKCE and matches the userinfo email", async () => {
    const { calls, fetchImpl } = recordingFetch(async (url) =>
      url.endsWith("/token")
        ? Response.json({ access_token: "token-1", token_type: "Bearer" })
        : Response.json({
            email: "Member@Console.Example",
            email_verified: true,
            sub: "subject-1",
          }),
    );
    const result = await exchangeOAuthCode(configuredEnv, users, input, { fetchImpl });
    expect(result.user?.id).toBe("u-member");
    expect(calls.map((entry) => entry.url)).toEqual([
      "https://idp.example/token",
      "https://idp.example/userinfo",
    ]);
    const body = calls[0]?.init?.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("auth-code");
    expect(body.get("code_verifier")).toBe("pkce-verifier");
    expect(body.get("client_id")).toBe("console-client");
    expect(body.get("client_secret")).toBe("console-secret");
    expect(body.get("redirect_uri")).toBe(input.redirectUri);
    const userinfoHeaders = calls[1]?.init?.headers as Record<string, string>;
    expect(userinfoHeaders.authorization).toBe("Bearer token-1");
  });

  it("fails when the userinfo email matches no console user", async () => {
    const { fetchImpl } = recordingFetch(async (url) =>
      url.endsWith("/token")
        ? Response.json({ access_token: "token-1" })
        : Response.json({ email: "stranger@example.com" }),
    );
    const result = await exchangeOAuthCode(configuredEnv, users, input, { fetchImpl });
    expect(result.user).toBeNull();
    expect(result.detail).toContain("matches no console user");
  });

  it("fails when the userinfo email is not verified", async () => {
    const { fetchImpl } = recordingFetch(async (url) =>
      url.endsWith("/token")
        ? Response.json({ access_token: "access-1" })
        : Response.json({ email: "member@console.example", email_verified: false }),
    );
    const result = await exchangeOAuthCode(configuredEnv, users, input, { fetchImpl });
    expect(result.user).toBeNull();
    expect(result.detail).toContain("not verified");
  });

  it("fails when the token endpoint rejects the code", async () => {
    const { calls, fetchImpl } = recordingFetch(async () =>
      Response.json({ error: "invalid_grant" }, { status: 400 }),
    );
    const result = await exchangeOAuthCode(configuredEnv, users, input, { fetchImpl });
    expect(result.user).toBeNull();
    expect(result.detail).toContain("token endpoint answered 400");
    expect(calls).toHaveLength(1);
  });

  it("fails on malformed token and userinfo answers", async () => {
    const noToken = recordingFetch(async () => Response.json({ token_type: "Bearer" }));
    expect(
      (await exchangeOAuthCode(configuredEnv, users, input, { fetchImpl: noToken.fetchImpl })).user,
    ).toBeNull();
    const notObject = recordingFetch(async () => Response.json("nope"));
    expect(
      (await exchangeOAuthCode(configuredEnv, users, input, { fetchImpl: notObject.fetchImpl }))
        .user,
    ).toBeNull();
    const userinfoDown = recordingFetch(async (url) =>
      url.endsWith("/token")
        ? Response.json({ access_token: "token-1" })
        : Response.json({ error: "down" }, { status: 503 }),
    );
    const down = await exchangeOAuthCode(configuredEnv, users, input, {
      fetchImpl: userinfoDown.fetchImpl,
    });
    expect(down.detail).toContain("userinfo endpoint answered 503");
    const noEmail = recordingFetch(async (url) =>
      url.endsWith("/token")
        ? Response.json({ access_token: "token-1" })
        : Response.json({ sub: "subject-1" }),
    );
    const missing = await exchangeOAuthCode(configuredEnv, users, input, {
      fetchImpl: noEmail.fetchImpl,
    });
    expect(missing.detail).toContain("no email");
    const throwing: FetchLike = async () => {
      throw new Error("network down");
    };
    const failed = await exchangeOAuthCode(configuredEnv, users, input, { fetchImpl: throwing });
    expect(failed).toEqual({ detail: "provider request failed", user: null });
  });
});

describe("passkey policy", () => {
  it("derives the rp id and origins from the origin", () => {
    expect(passkeyPolicyFor(makeEnv(), "http://localhost:5173")).toEqual({
      origins: ["http://localhost:5173", "http://localhost"],
      rpId: "localhost",
      rpName: "Admin Console",
    });
    expect(passkeyPolicyFor(makeEnv({ APP_ENV: "production" }), "https://console.example")).toEqual(
      {
        origins: ["https://console.example"],
        rpId: "console.example",
        rpName: "Admin Console",
      },
    );
    expect(passkeyPolicyFor(makeEnv(), "http://localhost").origins).toEqual(["http://localhost"]);
    expect(
      passkeyPolicyFor(makeEnv({ PASSKEY_RP_ID: "example.com" }), "http://localhost:5173").rpId,
    ).toBe("example.com");
    expect(() => passkeyPolicyFor(makeEnv(), undefined)).toThrow("without a site");
  });
});

describe("passkey flow", () => {
  it("issues authentication options and protects registration", async () => {
    const app = makeApp();
    const options = await call(app, "POST", "/api/auth/passkey/authenticate/options", {
      body: {},
    });
    expect(options.status).toBe(200);
    const body = (await options.json()) as { challenge: string; rpId: string };
    expect(body.rpId).toBe("localhost");
    expect(body.challenge.length).toBeGreaterThan(20);
    const register = await call(app, "POST", "/api/auth/passkey/register/options");
    expect(register.status).toBe(401);
  });

  it("registers a passkey and signs in with it after signing out", async () => {
    const app = makeApp();
    const authenticator = await makeAuthenticator();
    const { csrf } = await logIn(app, "admin@console.example", "harbor-light");
    const noCsrf = await call(app, "POST", "/api/auth/passkey/register/options");
    expect(noCsrf.status).toBe(403);
    const optionsResponse = await call(app, "POST", "/api/auth/passkey/register/options", {
      csrf,
    });
    expect(optionsResponse.status).toBe(200);
    const options = (await optionsResponse.json()) as {
      challenge: string;
      excludeCredentials: { id: string }[];
      rp: { id: string; name: string };
      user: { id: string; name: string };
    };
    expect(options.rp).toEqual({ id: "localhost", name: "Admin Console" });
    expect(options.user).toMatchObject({ id: "u-admin", name: "admin@console.example" });
    expect(options.excludeCredentials).toEqual([]);
    const registration = await registrationResponse(authenticator, options.challenge);
    const verified = await call(app, "POST", "/api/auth/passkey/register/verify", {
      body: {
        challenge: options.challenge,
        id: registration.id,
        response: {
          attestationObject: registration.attestationObject,
          clientDataJSON: registration.clientDataJSON,
        },
      },
      csrf,
    });
    expect(verified.status).toBe(200);
    expect(await verified.json()).toEqual({ id: registration.id, ok: true });

    const againResponse = await call(app, "POST", "/api/auth/passkey/register/options", { csrf });
    const again = (await againResponse.json()) as { excludeCredentials: { id: string }[] };
    expect(again.excludeCredentials).toEqual([{ id: registration.id, type: "public-key" }]);

    const logout = await call(app, "POST", "/api/logout", { csrf });
    expect(logout.status).toBe(200);
    expect((await call(app, "GET", "/api/me")).status).toBe(401);

    const authOptionsResponse = await call(app, "POST", "/api/auth/passkey/authenticate/options", {
      body: {},
    });
    const authOptions = (await authOptionsResponse.json()) as {
      challenge: string;
      rpId: string;
    };
    expect(authOptions.rpId).toBe("localhost");
    const assertion = await assertionResponse(authenticator, authOptions.challenge);
    const signedIn = await call(app, "POST", "/api/auth/passkey/authenticate/verify", {
      body: {
        challenge: authOptions.challenge,
        id: assertion.id,
        response: {
          authenticatorData: assertion.authenticatorData,
          clientDataJSON: assertion.clientDataJSON,
          signature: assertion.signature,
          userHandle: assertion.userHandle,
        },
      },
    });
    expect(signedIn.status).toBe(200);
    expect(await signedIn.json()).toEqual({ name: "Alex Morgan", role: "admin" });
    const me = await call(app, "GET", "/api/me");
    expect(me.status).toBe(200);
    expect(((await me.json()) as { id: string }).id).toBe("u-admin");
    expect(app.ctx.passkeys.get(registration.id)?.credential.signCount).toBe(2);
  });

  it("lists only the named user's credentials in authentication options", async () => {
    const app = makeApp();
    app.ctx.passkeys.set("cred-admin", {
      credential: { id: "cred-admin", publicKeyJwk: {}, signCount: 0 },
      userId: "u-admin",
    });
    app.ctx.passkeys.set("cred-member", {
      credential: { id: "cred-member", publicKeyJwk: {}, signCount: 0 },
      userId: "u-member",
    });
    const optionsResponse = await call(app, "POST", "/api/auth/passkey/authenticate/options", {
      body: { userId: "u-admin" },
    });
    expect(optionsResponse.status).toBe(200);
    const options = (await optionsResponse.json()) as {
      allowCredentials: { id: string; type: string }[];
    };
    expect(options.allowCredentials).toEqual([{ id: "cred-admin", type: "public-key" }]);
  });

  it("rejects a credential whose user no longer exists", async () => {
    const app = makeApp();
    app.ctx.passkeys.set("cred-gone", {
      credential: { id: "cred-gone", publicKeyJwk: {}, signCount: 0 },
      userId: "u-gone",
    });
    const optionsResponse = await call(app, "POST", "/api/auth/passkey/authenticate/options", {
      body: {},
    });
    const options = (await optionsResponse.json()) as { challenge: string };
    const failed = await call(app, "POST", "/api/auth/passkey/authenticate/verify", {
      body: {
        challenge: options.challenge,
        id: "cred-gone",
        response: {
          authenticatorData: "AAAA",
          clientDataJSON: "AAAA",
          signature: "AAAA",
          userHandle: null,
        },
      },
    });
    expect(failed.status).toBe(400);
  });

  it("falls back to the session name in registration options when the user is gone", async () => {
    const app = makeApp();
    const { csrf } = await logIn(app, "admin@console.example", "harbor-light");
    app.ctx.users = app.ctx.users.filter((user) => user.id !== "u-admin");
    const optionsResponse = await call(app, "POST", "/api/auth/passkey/register/options", {
      csrf,
    });
    expect(optionsResponse.status).toBe(200);
    const options = (await optionsResponse.json()) as {
      user: { displayName: string; id: string; name: string };
    };
    expect(options.user).toEqual({
      displayName: "Alex Morgan",
      id: "u-admin",
      name: "Alex Morgan",
    });
  });

  it("rate limits authentication failures by credential id", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const optionsResponse = await call(app, "POST", "/api/auth/passkey/authenticate/options", {
        body: {},
      });
      const options = (await optionsResponse.json()) as { challenge: string };
      const failed = await call(app, "POST", "/api/auth/passkey/authenticate/verify", {
        body: {
          challenge: options.challenge,
          id: "unknown-credential",
          response: {
            authenticatorData: "AAAA",
            clientDataJSON: "AAAA",
            signature: "AAAA",
            userHandle: null,
          },
        },
      });
      expect(failed.status).toBe(400);
    }
    const optionsResponse = await call(app, "POST", "/api/auth/passkey/authenticate/options", {
      body: {},
    });
    const options = (await optionsResponse.json()) as { challenge: string };
    const blocked = await call(app, "POST", "/api/auth/passkey/authenticate/verify", {
      body: {
        challenge: options.challenge,
        id: "unknown-credential",
        response: {
          authenticatorData: "AAAA",
          clientDataJSON: "AAAA",
          signature: "AAAA",
          userHandle: null,
        },
      },
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});
