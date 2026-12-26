import { describe, expect, it } from "vite-plus/test";
import { createDispatcher } from "@kamski-js/backend";
import { defineOAuthEndpoints } from "./index.ts";
import { createKvAuthStateStore } from "@kamski-js/stores/kv";
import { createMemoryAuthStateStore, type AuthStateStore } from "@kamski-js/stores";
import { base64UrlDecode } from "./auth-state.ts";
import { decodeCbor } from "./cbor.ts";
import { cookiePair, manager, type SessionData } from "./session.test-helpers.ts";
import type { Ctx } from "./passkey.test-helpers.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

function nestedCbor(depth: number): Uint8Array {
  return new Uint8Array([...Array.from({ length: depth }, () => 0x81), 0x01]);
}

describe("auth state stores", () => {
  it("stores one-time values in memory with expiry and bounds", async () => {
    const store = createMemoryAuthStateStore<string>({ maxEntries: 2 });
    await store.put("a", "1", 60);
    await store.put("b", "2", 60);
    await store.put("c", "3", 60);
    await expect(store.take("a")).resolves.toBeNull();
    await expect(store.take("b")).resolves.toBe("2");
    await expect(store.take("b")).resolves.toBeNull();
    await store.put("old", "x", -1);
    await store.put("new", "y", 60);
    await expect(store.take("old")).resolves.toBeNull();
    expect(() => createMemoryAuthStateStore({ maxEntries: 0 })).toThrow("positive integer");
  });

  it("stores one-time values in KV", async () => {
    const entries = new Map<string, string>(),
      ttls: number[] = [],
      store = createKvAuthStateStore<{ n: number }>({
        delete: async (key) => {
          entries.delete(key);
        },
        get: async (key) => entries.get(key) ?? null,
        put: async (key, value, options) => {
          entries.set(key, value);
          ttls.push(options?.expirationTtl ?? 0);
        },
      });
    await store.put("id", { n: 1 }, 30);
    expect(ttls).toEqual([60]);
    await expect(store.take("id")).resolves.toEqual({ n: 1 });
    await expect(store.take("id")).resolves.toBeNull();
    entries.set("auth-state:bad", "not json");
    await expect(store.take("bad")).resolves.toBeNull();
  });
});

describe("base64url", () => {
  it("rejects undecodable input", () => {
    expect(base64UrlDecode("A")).toBeNull();
    expect(base64UrlDecode("a b")).toBeNull();
  });
});

describe("cbor decoder", () => {
  it("decodes the WebAuthn subset and rejects the rest", () => {
    expect(decodeCbor(new Uint8Array([0x01])).value).toBe(1);
    expect(decodeCbor(new Uint8Array([0x20])).value).toBe(-1);
    expect(decodeCbor(new Uint8Array([0x18, 0x64])).value).toBe(100);
    expect(decodeCbor(new Uint8Array([0x19, 0x01, 0x00])).value).toBe(256);
    expect(decodeCbor(new Uint8Array([0x1a, 0, 1, 0, 0])).value).toBe(65_536);
    expect(decodeCbor(new Uint8Array([0x1b, 0, 0, 0, 1, 0, 0, 0, 0])).value).toBe(4_294_967_296);
    expect(decodeCbor(new Uint8Array([0x62, 0x68, 0x69])).value).toBe("hi");
    expect(decodeCbor(new Uint8Array([0x82, 0x01, 0x02])).value).toEqual([1, 2]);
    expect(decodeCbor(new Uint8Array([0xf4])).value).toBe(false);
    expect(decodeCbor(new Uint8Array([0xf5])).value).toBe(true);
    expect(decodeCbor(new Uint8Array([0xf6])).value).toBeNull();
    expect(decodeCbor(new Uint8Array([0x01, 0x02])).rest).toEqual(new Uint8Array([2]));
    expect(decodeCbor(nestedCbor(64)).value).toBeDefined();
    expect(() => decodeCbor(nestedCbor(65))).toThrow("maximum depth");
    expect(() => decodeCbor(new Uint8Array([0xa2, 0x01, 0x02, 0x01, 0x03]))).toThrow("duplicated");
    expect(() => decodeCbor(new Uint8Array([0x61, 0xff]))).toThrow();
    expect(() => decodeCbor(new Uint8Array([0xf7]))).toThrow("CBOR major type");
    expect(() => decodeCbor(new Uint8Array([]))).toThrow(
      "CBOR data ends before the value is complete",
    );
    expect(() => decodeCbor(new Uint8Array([0x42, 0x01]))).toThrow(
      "CBOR data ends before the value is complete",
    );
    expect(() => decodeCbor(new Uint8Array([0x1c]))).toThrow("CBOR additional information");
    expect(() => decodeCbor(new Uint8Array([0xc0]))).toThrow("CBOR major type");
    expect(() => decodeCbor(new Uint8Array([0xa1, 0x81, 0x01, 0x02]))).toThrow("map key must be");
    expect(() =>
      decodeCbor(new Uint8Array([0x1b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])),
    ).toThrow("safe integer range");
  });
});

function oauthSetup(exchangeResult: { id: string } | null | Error) {
  const ctx: Ctx = { credentials: new Map(), failures: [] },
    endpoints = defineOAuthEndpoints<Ctx, { id: string }, SessionData>({
      exchange: async ({ code, codeVerifier, nonce }) => {
        ctx.failures.push(`exchange:${code}:${codeVerifier.length > 20}:${nonce.length > 20}`);
        if (exchangeResult instanceof Error) {
          throw exchangeResult;
        }
        return exchangeResult;
      },
      onFailure: (reason) => {
        ctx.failures.push(reason);
      },
      provider: {
        authorizationUrl: "https://provider.example/authorize",
        clientId: "client-1",
        extraParams: { prompt: "consent" },
        scopes: ["openid", "profile"],
      },
      redirectUri: "https://app.example/api/auth/oauth/callback",
      session: (principal) => ({ userId: principal.id }),
      sessions: manager(),
      stateStore: createMemoryAuthStateStore(),
    }),
    handler = createDispatcher([entryOf(endpoints.authorize), entryOf(endpoints.callback)], ctx);
  return { ctx, endpoints, handler };
}

async function authorizeOAuth(handler: (request: Request) => Promise<Response>) {
  const response = await handler(new Request("http://localhost/api/auth/oauth?returnTo=/admin")),
    location = new URL(response.headers.get("location") as string),
    cookie = cookiePair(String(response.headers.getSetCookie()[0]));
  return { cookie, location, response };
}

function oauthDefine(
  provider: {
    authorizationUrl: string;
    clientId: string;
    extraParams?: Record<string, string>;
  },
  stateStore: AuthStateStore<never> = createMemoryAuthStateStore(),
) {
  return defineOAuthEndpoints<Ctx, { id: string }, SessionData>({
    exchange: async () => ({ id: "u-1" }),
    provider,
    redirectUri: "https://app.example/callback",
    session: (principal) => ({ userId: principal.id }),
    sessions: manager(),
    stateStore,
  });
}

describe("oauth provider declaration", () => {
  it("rejects reserved extra params and unsafe authorization urls", () => {
    expect(() =>
      oauthDefine({
        authorizationUrl: "https://provider.example/authorize",
        clientId: "client-1",
        extraParams: { state: "fixed" },
      }),
    ).toThrow("reserved parameter state");
    const { scope: _scope, ...undeclaredStateStore } = createMemoryAuthStateStore();
    expect(() =>
      oauthDefine(
        { authorizationUrl: "https://provider.example/authorize", clientId: "client-1" },
        undeclaredStateStore as never,
      ),
    ).toThrow("oauth endpoints stateStore must be an auth state store");
    expect(() =>
      oauthDefine({ authorizationUrl: "http://provider.example/authorize", clientId: "client-1" }),
    ).toThrow("must use https");
    expect(() => oauthDefine({ authorizationUrl: "not a url", clientId: "client-1" })).toThrow(
      "absolute URL",
    );
    expect(() =>
      oauthDefine({
        authorizationUrl: "https://user:pass@provider.example/authorize",
        clientId: "client-1",
      }),
    ).toThrow("credentials or a fragment");
    expect(
      oauthDefine({ authorizationUrl: "http://localhost:8080/authorize", clientId: "client-1" }),
    ).toBeDefined();
  });
});

describe("oauth endpoints", () => {
  it("redirects to the provider with PKCE and completes the callback", async () => {
    const { ctx, handler } = oauthSetup({ id: "u-1" }),
      { cookie, location, response } = await authorizeOAuth(handler);
    expect(response.status).toBe(302);
    expect(location.origin).toBe("https://provider.example");
    expect(location.searchParams.get("response_type")).toBe("code");
    expect(location.searchParams.get("client_id")).toBe("client-1");
    expect(location.searchParams.get("scope")).toBe("openid profile");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("prompt")).toBe("consent");
    const state = location.searchParams.get("state") as string;
    expect(cookie).toContain(state);
    expect(response.headers.getSetCookie()[0]).toContain("Path=/;");
    expect(response.headers.getSetCookie()[0]).not.toContain("Path=/api/auth/oauth/callback");
    const callback = await handler(
      new Request(`http://localhost/api/auth/oauth/callback?code=abc&state=${state}`, {
        headers: { cookie },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/admin");
    expect(callback.headers.getSetCookie()).toHaveLength(3);
    expect(ctx.failures[0]).toContain("exchange:abc:true:true");
    const replay = await handler(
      new Request(`http://localhost/api/auth/oauth/callback?code=abc&state=${state}`, {
        headers: { cookie },
      }),
    );
    expect(replay.headers.get("location")).toContain("error=oauth_failed");
  });

  it("fails closed on state, provider, and exchange problems", async () => {
    const { ctx, handler } = oauthSetup(null);
    const noCookie = await handler(
      new Request("http://localhost/api/auth/oauth/callback?code=abc&state=x", {
        headers: { cookie: "theme=dark" },
      }),
    );
    expect(noCookie.headers.get("location")).toBe("/login?error=oauth_failed");
    const duplicate = await handler(
      new Request("http://localhost/api/auth/oauth/callback?code=abc&state=x", {
        headers: { cookie: "__Host-kamski_oauth_state=x; __Host-kamski_oauth_state=x" },
      }),
    );
    expect(duplicate.headers.get("location")).toBe("/login?error=oauth_failed");
    const noHeader = await handler(
      new Request("http://localhost/api/auth/oauth/callback?code=abc&state=x"),
    );
    expect(noHeader.headers.get("location")).toBe("/login?error=oauth_failed");
    const longer = await handler(
      new Request("http://localhost/api/auth/oauth/callback?code=abc&state=longer-than-cookie", {
        headers: { cookie: "__Host-kamski_oauth_state=short" },
      }),
    );
    expect(longer.headers.get("location")).toContain("oauth_failed");
    const shorter = await handler(
      new Request("http://localhost/api/auth/oauth/callback?code=abc&state=x", {
        headers: { cookie: "__Host-kamski_oauth_state=longer-than-state" },
      }),
    );
    expect(shorter.headers.get("location")).toContain("oauth_failed");
    const first = await authorizeOAuth(handler),
      state = first.location.searchParams.get("state") as string;
    const providerError = await handler(
      new Request(`http://localhost/api/auth/oauth/callback?error=access_denied&state=${state}`, {
        headers: { cookie: first.cookie },
      }),
    );
    expect(providerError.headers.get("location")).toContain("oauth_failed");
    const second = await authorizeOAuth(handler),
      state2 = second.location.searchParams.get("state") as string;
    await handler(
      new Request(`http://localhost/api/auth/oauth/callback?state=${state2}`, {
        headers: { cookie: second.cookie },
      }),
    );
    const third = await authorizeOAuth(handler),
      state3 = third.location.searchParams.get("state") as string;
    await handler(
      new Request(`http://localhost/api/auth/oauth/callback?code=abc&state=${state3}`, {
        headers: { cookie: third.cookie },
      }),
    );
    expect(ctx.failures).toEqual([
      "state_mismatch",
      "state_mismatch",
      "state_mismatch",
      "state_mismatch",
      "state_mismatch",
      "provider_error:access_denied",
      "missing_code",
      "exchange:abc:true:true",
      "exchange_failed",
    ]);
    const failing = oauthSetup(new Error("boom")),
      auth = await authorizeOAuth(failing.handler),
      failingState = auth.location.searchParams.get("state") as string;
    await failing.handler(
      new Request(`http://localhost/api/auth/oauth/callback?code=abc&state=${failingState}`, {
        headers: { cookie: auth.cookie },
      }),
    );
    expect(failing.ctx.failures).toContain("exchange_failed");
    expect(() =>
      defineOAuthEndpoints({
        exchange: async () => null,
        provider: { authorizationUrl: "https://p.example", clientId: "c" },
        redirectUri: "https://app.example/cb",
        session: () => ({ userId: "u" }),
        sessions: manager(),
        stateStore: createMemoryAuthStateStore(),
        stateTtlSeconds: 10,
      }),
    ).toThrow("stateTtlSeconds must be");
  });
});

describe("oauth declaration variants", () => {
  it("supports a ctx-derived redirect URI and a failure path with a query", async () => {
    const ctx: Ctx = { credentials: new Map(), failures: [] },
      endpoints = defineOAuthEndpoints<Ctx, { id: string }, SessionData>({
        authorizePath: "/auth/start",
        callbackPath: "/auth/done",
        cookieName: "oauth_state",
        defaultReturnTo: "/home",
        exchange: async () => null,
        failurePath: "/login?next=/home",
        provider: { authorizationUrl: "https://provider.example/authorize", clientId: "c" },
        redirectUri: () => "https://app.example/auth/done",
        session: (principal) => ({ userId: principal.id }),
        sessions: manager(),
        stateStore: createMemoryAuthStateStore(),
      }),
      handler = createDispatcher([entryOf(endpoints.authorize), entryOf(endpoints.callback)], ctx),
      start = await handler(
        new Request("http://localhost/auth/start?returnTo=https://evil.example"),
      ),
      location = new URL(start.headers.get("location") as string);
    expect(location.searchParams.get("scope")).toBeNull();
    expect(location.searchParams.get("redirect_uri")).toBe("https://app.example/auth/done");
    expect(start.headers.getSetCookie()[0]).toContain("Path=/auth/done;");
    const state = location.searchParams.get("state") as string,
      cookie = cookiePair(String(start.headers.getSetCookie()[0])),
      done = await handler(
        new Request(`http://localhost/auth/done?code=abc&state=${state}`, {
          headers: { cookie: `other=1; ${cookie}; theme=dark` },
        }),
      );
    expect(done.headers.get("location")).toBe("/login?next=/home&error=oauth_failed");
  });
});
