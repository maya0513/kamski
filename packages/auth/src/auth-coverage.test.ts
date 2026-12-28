import { createDispatcher, defineRequirement, defineSecret } from "@kamski-js/backend";
import { createMemoryAuthStateStore, createMemorySessionStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { describe, expect, it, vi } from "vite-plus/test";
import { base64UrlDecode, base64UrlEncode } from "./auth-state.ts";
import { decodeCbor } from "./cbor.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import {
  defineDeferredSessionManager,
  defineOAuthEndpoints,
  definePasskeyEndpoints,
  verifyPasskeyRegistration,
} from "./index.ts";
import { policy } from "./passkey.test-helpers.ts";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData,
} from "./session.test-helpers.ts";

describe("auth boundary cases", () => {
  it("rejects a truncated CBOR argument", () => {
    expect(() => decodeCbor(new Uint8Array([0x18]))).toThrow(
      "CBOR data ends before the value is complete",
    );
  });

  it("rejects non-canonical and non-string base64url", async () => {
    expect(base64UrlDecode("AB")).toBeNull();
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: {
          attestationObject: base64UrlEncode(new Uint8Array([0xA0])),
          clientDataJSON: 42 as never,
          id: "credential-1",
        },
      }),
    ).rejects.toThrow("clientDataJSON must be base64url");
  });

  it("rejects an OAuth provider without a client id", () => {
    expect(() =>
      defineOAuthEndpoints({
        exchange: async () => null,
        provider: { authorizationUrl: "https://provider.example/authorize", clientId: "" },
        redirectUri: "https://app.example/callback",
        session: (principal: { id: string }): SessionData => ({ userId: principal.id }),
        sessions: manager(),
        stateStore: createMemoryAuthStateStore(),
      }),
    ).toThrow("non-empty clientId");
  });

  it("rejects client data that is not JSON", async () => {
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: {
          attestationObject: base64UrlEncode(new Uint8Array([0xA0])),
          clientDataJSON: base64UrlEncode(new TextEncoder().encode("not json")),
          id: "credential-1",
        },
      }),
    ).rejects.toThrow("client data must be an object");
  });

  it("destroys a presented session through the deferred manager", async () => {
    const deferred = defineDeferredSessionManager<SessionData>({
        secret: defineSecret({
          developmentDefault: "d".repeat(40),
          name: "SESSION_SECRET",
        }),
        store: createMemorySessionStore<SessionData>(),
      }),
      created = await deferred.sessions.createSession({ userId: "u-1" }),
      request = requestWithCookie(cookiePair(created.setCookie));
    await expect(deferred.sessions.destroyPresentedSession(request)).resolves.not.toBeNull();
    await expect(deferred.sessions.readSession(request)).resolves.toBeNull();
  });

  it("truncates a rotated session at the absolute cap", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      const sessions = manager({
          slidingExpiration: { maxLifetimeSeconds: 5400 },
          ttlSeconds: 3600,
        }),
        created = await sessions.createSession({ userId: "u-1" });
      now.mockReturnValue(1_000_000 + 5_300_500);
      const rotated = await sessions.rotateSession(
        requestWithCookie(cookiePair(created.setCookie)),
        { userId: "u-1" },
      );
      expect(rotated.session.id.startsWith("1000000.")).toBe(true);
      expect(rotated.setCookie).toContain("Max-Age=99");
      await expect(
        sessions.readSession(requestWithCookie(cookiePair(created.setCookie))),
      ).resolves.toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("lists excluded credentials in registration options", async () => {
    const endpoints = definePasskeyEndpoints<
        Record<string, never>,
        { id: string },
        SessionData,
        { id: string },
        { id: string }
      >({
        challengeStore: createMemoryAuthStateStore(),
        credentialById: async () => null,
        credentialsOf: async () => [],
        excludeCredentialsOf: async () => [
          { id: "credential-1", publicKeyJwk: { kty: "EC" }, signCount: 1 },
        ],
        output: v.object({ id: v.string() }),
        policy,
        present: (principal) => principal,
        register: async () => {},
        requirement: defineRequirement("signed-in", () => ({
          ok: true as const,
          value: { id: "u-1" },
        })),
        session: (principal) => ({ userId: principal.id }),
        sessions: manager(),
        user: (auth) => ({ displayName: "Mina", id: auth.id, name: "mina" }),
      }),
      handler = createDispatcher([entryOf(endpoints.registerOptions)], {}),
      response = await handler(
        new Request("http://localhost/api/auth/passkey/register/options", {
          body: "{}",
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
      ),
      body = (await response.json()) as { excludeCredentials: unknown };
    expect(response.status).toBe(200);
    expect(body.excludeCredentials).toEqual([{ id: "credential-1", type: "public-key" }]);
  });
});
