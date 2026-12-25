import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineRequirement, type RateLimitDeclaration } from "@kamski-js/backend";
import { createMemoryAuthStateStore, createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import {
  defineOAuthEndpoints,
  definePasskeyEndpoints,
  type OAuthCallbackInputSpec,
  type PasskeyAuthenticateVerifyInputSpec,
  type PasskeyCredential,
  type PasskeyEndpointsPolicy,
} from "./index.ts";
import { base64UrlEncode } from "./auth-state.ts";
import { manager, type SessionData } from "./session.test-helpers.ts";
import { assertion, makeAuthenticator, policy, registration } from "./passkey.test-helpers.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

interface Ctx {
  authorizationUrl: string;
  clientId: string;
  credentials: Map<string, PasskeyCredential>;
  origins: readonly string[];
  requireUserVerification: boolean;
  rpId: string;
  rpName: string;
}

function makeCtx(): Ctx {
  return {
    authorizationUrl: "https://provider.example/authorize",
    clientId: "client-1",
    credentials: new Map(),
    origins: policy.origins,
    requireUserVerification: false,
    rpId: "app.example",
    rpName: "App",
  };
}

function oauthEndpoints(rateLimits?: readonly RateLimitDeclaration<OAuthCallbackInputSpec, Ctx>[]) {
  return defineOAuthEndpoints<Ctx, { id: string }, SessionData>({
    exchange: async () => ({ id: "u-1" }),
    provider: (context) => ({
      authorizationUrl: context.authorizationUrl,
      clientId: context.clientId,
      scopes: ["openid"],
    }),
    rateLimits,
    redirectUri: "https://app.example/api/auth/oauth/callback",
    session: (principal) => ({ userId: principal.id }),
    sessions: manager(),
    stateStore: createMemoryAuthStateStore(),
  });
}

function passkeyEndpoints(
  rateLimits?: readonly RateLimitDeclaration<PasskeyAuthenticateVerifyInputSpec, Ctx>[],
  policyOverride?: PasskeyEndpointsPolicy,
) {
  const requirement = defineRequirement("signed-in", () => ({
    ok: true as const,
    value: { id: "u-1", name: "Mina" },
  }));
  return definePasskeyEndpoints<
    Ctx,
    { id: string; name: string },
    SessionData,
    { name: string },
    { id: string; name: string }
  >({
    challengeStore: createMemoryAuthStateStore(),
    credentialById: async (id, context) => {
      const credential = context.credentials.get(id);
      return credential === undefined
        ? null
        : { credential, principal: { id: "u-1", name: "Mina" } };
    },
    credentialsOf: async (_userId, context) => [...context.credentials.values()],
    output: v.object({ name: v.string() }),
    policy:
      policyOverride ??
      ((context): PasskeyEndpointsPolicy => ({
        origins: context.origins,
        requireUserVerification: context.requireUserVerification,
        rpId: context.rpId,
        rpName: context.rpName,
      })),
    present: (principal) => ({ name: principal.name }),
    rateLimits,
    register: async (_auth, credential, context) => {
      context.credentials.set(credential.id, credential);
    },
    requirement,
    session: (principal) => ({ userId: principal.id }),
    sessions: manager(),
    user: (auth) => ({ displayName: auth.name, id: auth.id, name: auth.name }),
  });
}

function passkeySetup(
  ctx: Ctx,
  rateLimits?: readonly RateLimitDeclaration<PasskeyAuthenticateVerifyInputSpec, Ctx>[],
) {
  const endpoints = passkeyEndpoints(rateLimits),
    handler = createDispatcher(
      [
        entryOf(endpoints.registerOptions),
        entryOf(endpoints.registerVerify),
        entryOf(endpoints.authenticateOptions),
        entryOf(endpoints.authenticateVerify),
      ],
      ctx,
    ),
    post = async (path: string, body: unknown): Promise<Response> =>
      handler(
        new Request(`http://localhost${path}`, {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
      );
  return { endpoints, post };
}

describe("oauth provider function", () => {
  it("resolves the provider from ctx on every authorize request", async () => {
    const ctx = makeCtx(),
      endpoints = oauthEndpoints(),
      handler = createDispatcher([entryOf(endpoints.authorize), entryOf(endpoints.callback)], ctx);
    const first = await handler(new Request("http://localhost/api/auth/oauth")),
      firstLocation = new URL(String(first.headers.get("location")));
    expect(first.status).toBe(302);
    expect(firstLocation.origin).toBe("https://provider.example");
    expect(firstLocation.searchParams.get("client_id")).toBe("client-1");
    expect(firstLocation.searchParams.get("scope")).toBe("openid");
    ctx.clientId = "client-2";
    ctx.authorizationUrl = "https://other-provider.example/authorize";
    const second = await handler(new Request("http://localhost/api/auth/oauth")),
      secondLocation = new URL(String(second.headers.get("location")));
    expect(secondLocation.origin).toBe("https://other-provider.example");
    expect(secondLocation.searchParams.get("client_id")).toBe("client-2");
  });

  it("rejects an invalid resolved provider instead of redirecting", async () => {
    const ctx = makeCtx(),
      endpoints = oauthEndpoints(),
      handler = createDispatcher([entryOf(endpoints.authorize), entryOf(endpoints.callback)], ctx);
    ctx.authorizationUrl = "http://provider.example/authorize";
    const insecure = await handler(new Request("http://localhost/api/auth/oauth"));
    expect(insecure.status).toBe(500);
    await expect(insecure.json()).resolves.toEqual({ error: "internal_error" });
    ctx.authorizationUrl = "not a url";
    const malformed = await handler(new Request("http://localhost/api/auth/oauth"));
    expect(malformed.status).toBe(500);
  });
});

describe("rateLimits option shape", () => {
  it("rejects the singular rateLimit option on oauth and passkey endpoints", () => {
    expect(() =>
      defineOAuthEndpoints({
        exchange: async () => ({ id: "u-1" }),
        provider: { authorizationUrl: "https://provider.example/authorize", clientId: "c" },
        rateLimit: {
          key: "ip",
          limit: 1,
          onMissingIp: "reject",
          store: createMemoryRateLimitStore(),
          windowSeconds: 60,
        },
        redirectUri: "https://app.example/callback",
        session: (principal: { id: string }) => ({ userId: principal.id }),
        sessions: manager(),
        stateStore: createMemoryAuthStateStore(),
      } as never),
    ).toThrow("oauth endpoints declares rateLimit: declare rateLimits as an array");
    expect(() =>
      passkeyEndpoints([
        { key: "ip", limit: 1, store: createMemoryRateLimitStore(), windowSeconds: 60 },
      ] as never),
    ).toThrow("without onMissingIp");
  });
});

describe("oauth callback rate limit", () => {
  it("answers 429 once the declared limit is spent for a key", async () => {
    const ctx = makeCtx(),
      endpoints = oauthEndpoints([
        {
          key: (input) => input.query.state ?? "missing",
          limit: 1,
          store: createMemoryRateLimitStore(),
          windowSeconds: 60,
        },
      ]),
      handler = createDispatcher([entryOf(endpoints.authorize), entryOf(endpoints.callback)], ctx),
      callback = async (state: string): Promise<Response> =>
        handler(new Request(`http://localhost/api/auth/oauth/callback?code=abc&state=${state}`));
    expect(Object.keys(endpoints.authorize.errors)).toEqual(["302"]);
    expect(Object.keys(endpoints.callback.errors)).toEqual(["302", "429"]);
    expect((await callback("one")).status).toBe(302);
    const limited = await callback("one");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    await expect(limited.json()).resolves.toEqual({ error: "rate_limited" });
    expect((await callback("two")).status).toBe(302);
  });
});

describe("passkey policy function", () => {
  it("resolves the policy from ctx across options and verify", async () => {
    const ctx = makeCtx(),
      { post } = passkeySetup(ctx),
      auth = await makeAuthenticator(),
      credentialId = base64UrlEncode(auth.credentialId);
    const registerOptions = (await (
      await post("/api/auth/passkey/register/options", {})
    ).json()) as {
      authenticatorSelection: { userVerification: string };
      challenge: string;
      rp: { id: string; name: string };
    };
    expect(registerOptions.rp).toEqual({ id: "app.example", name: "App" });
    expect(registerOptions.authenticatorSelection.userVerification).toBe("preferred");
    const registered = await post("/api/auth/passkey/register/verify", {
      challenge: registerOptions.challenge,
      id: credentialId,
      response: await registration(auth, registerOptions.challenge),
    });
    expect(registered.status).toBe(200);
    ctx.rpName = "Renamed";
    ctx.requireUserVerification = true;
    const renamed = (await (await post("/api/auth/passkey/register/options", {})).json()) as {
      authenticatorSelection: { userVerification: string };
      rp: { id: string; name: string };
    };
    expect(renamed.rp).toEqual({ id: "app.example", name: "Renamed" });
    expect(renamed.authenticatorSelection.userVerification).toBe("required");
    const authenticate = async (): Promise<Response> => {
      const options = (await (await post("/api/auth/passkey/authenticate/options", {})).json()) as {
        challenge: string;
        rpId: string;
        userVerification: string;
      };
      expect(options.rpId).toBe("app.example");
      expect(options.userVerification).toBe("required");
      return post("/api/auth/passkey/authenticate/verify", {
        challenge: options.challenge,
        id: credentialId,
        response: await assertion(auth, options.challenge),
      });
    };
    expect((await authenticate()).status).toBe(200);
    ctx.origins = ["https://other.example"];
    expect((await authenticate()).status).toBe(400);
    const rejectedRegister = (await (
      await post("/api/auth/passkey/register/options", {})
    ).json()) as { challenge: string };
    const rejected = await post("/api/auth/passkey/register/verify", {
      challenge: rejectedRegister.challenge,
      id: credentialId,
      response: await registration(auth, rejectedRegister.challenge),
    });
    expect(rejected.status).toBe(400);
    ctx.origins = policy.origins;
    expect((await authenticate()).status).toBe(200);
  });

  it("rejects an invalid resolved policy instead of issuing options", async () => {
    const invalid: [string, (ctx: Ctx) => void][] = [
      ["empty rpId", (ctx) => (ctx.rpId = "")],
      ["blank rpName", (ctx) => (ctx.rpName = " ")],
      [
        "non-boolean requireUserVerification",
        (ctx) => (ctx.requireUserVerification = "yes" as unknown as boolean),
      ],
      ["no origins", (ctx) => (ctx.origins = [])],
      ["malformed origin", (ctx) => (ctx.origins = ["not a url"])],
      ["insecure origin", (ctx) => (ctx.origins = ["http://app.example"])],
      ["origin with a path", (ctx) => (ctx.origins = ["https://app.example/path"])],
    ];
    const statuses = await Promise.all(
      invalid.map(async ([name, mutate]) => {
        const ctx = makeCtx();
        mutate(ctx);
        const { post } = passkeySetup(ctx),
          response = await post("/api/auth/passkey/authenticate/options", {});
        return [name, response.status] as const;
      }),
    );
    for (const [name, status] of statuses) {
      expect(status, name).toBe(500);
    }
    const ctx = makeCtx();
    ctx.origins = ["http://localhost:5173"];
    ctx.rpId = "localhost";
    const { post } = passkeySetup(ctx),
      response = await post("/api/auth/passkey/authenticate/options", {}),
      body = (await response.json()) as { rpId: string };
    expect(response.status).toBe(200);
    expect(body.rpId).toBe("localhost");
  });

  it("rejects an invalid static policy at declaration", () => {
    expect(() =>
      passkeyEndpoints(undefined, { origins: [], rpId: "app.example", rpName: "App" }),
    ).toThrow("origins must list at least one origin");
  });
});

describe("passkey authenticate verify rate limit", () => {
  it("answers 429 once the declared limit is spent for a key", async () => {
    const ctx = makeCtx(),
      { endpoints, post } = passkeySetup(ctx, [
        {
          key: (input) => input.body.id,
          limit: 1,
          store: createMemoryRateLimitStore(),
          windowSeconds: 60,
        },
      ]),
      verify = async (id: string): Promise<Response> =>
        post("/api/auth/passkey/authenticate/verify", {
          challenge: "unknown",
          id,
          response: { authenticatorData: "AA", clientDataJSON: "AA", signature: "AA" },
        });
    expect(Object.keys(endpoints.authenticateOptions.errors)).toEqual([]);
    expect(Object.keys(endpoints.authenticateVerify.errors)).toEqual(["400", "429"]);
    expect((await verify("cred-1")).status).toBe(400);
    const limited = await verify("cred-1");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    await expect(limited.json()).resolves.toEqual({ error: "rate_limited" });
    expect((await verify("cred-2")).status).toBe(400);
  });
});
