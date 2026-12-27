import { createMemorySessionStore } from "@kamski-js/stores";
import { describe, expect, it } from "vite-plus/test";
import { assertAuthStateTtl, base64UrlDecode, base64UrlEncode } from "./auth-state.ts";
import { decodeCbor } from "./cbor.ts";
import {
  createSessionManager,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from "./index.ts";
import { SESSION_REQUIREMENT_OPENAPI } from "./session-requirements.ts";
import { resolveSlidingExpiration } from "./session-sliding.ts";
import {
  assertion,
  attestationObject,
  cborEncode,
  makeAuthenticator,
  policy,
  registration,
  sha256,
} from "./passkey.test-helpers.ts";

describe("mutation anchors", () => {
  it("names type errors exactly", () => {
    expect(() => {
      assertAuthStateTtl("state ttl", "60" as never);
    }).toThrow("state ttl must be an integer from 60 to 3600");
    expect(() => resolveSlidingExpiration(true, "60" as never)).toThrow(
      "slidingExpiration requires a positive ttlSeconds",
    );
    expect(() => resolveSlidingExpiration({ renewWithinSeconds: "1" as never }, 60)).toThrow(
      "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds",
    );
    expect(() => resolveSlidingExpiration({ maxLifetimeSeconds: "120" as never }, 60)).toThrow(
      "slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds",
    );
    const store = createMemorySessionStore();
    expect(() => createSessionManager({ secret: 3 as never, store })).toThrow(
      "session secret must be at least 32 bytes",
    );
    expect(() =>
      createSessionManager({
        previousSecrets: "nope" as never,
        secret: "s".repeat(32),
        store,
      }),
    ).toThrow("previousSecrets must be an array of at most 4 secrets");
    expect(() =>
      createSessionManager({ secret: "s".repeat(32), store, ttlSeconds: "60" as never }),
    ).toThrow("ttlSeconds must be a positive finite number");
    expect(() =>
      createSessionManager({ cookieName: "bad name", secret: "s".repeat(32), store }),
    ).toThrow('cookie name "bad name" must be an RFC 6265 token');
    expect(() =>
      createSessionManager({ sameSite: "None" as never, secret: "s".repeat(32), store }),
    ).toThrow('sameSite must be "Lax" or "Strict"');
    expect(() => createSessionManager({ secret: "s".repeat(32), store: {} as never })).toThrow(
      "session manager store must be a session store with get, set, and delete",
    );
  });

  it("keeps requirement OpenAPI on the requirement", () => {
    const manager = createSessionManager({
        secret: "s".repeat(32),
        store: createMemorySessionStore(),
      }),
      requirement = manager.sessionRequirement() as unknown as { openapi?: unknown };
    expect(requirement.openapi).toBe(SESSION_REQUIREMENT_OPENAPI);
  });

  it("rejects nested CBOR maps past the depth cap and tagged values", () => {
    const nestedMap = new Uint8Array([...Array.from({ length: 65 }, () => [161, 1]).flat(), 2]);
    expect(() => decodeCbor(nestedMap)).toThrow("maximum depth");
    expect(() => decodeCbor(new Uint8Array([192, 1]))).toThrow("CBOR major type 6");
  });

  it("checks passkey ceremony details", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "c"),
      nullClientData = base64UrlEncode(new TextEncoder().encode("null"));
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: {
          ...good,
          clientDataJSON: nullClientData,
        },
      }),
    ).rejects.toThrow("client data must be an object");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: await registration(auth, "c", 0x41),
      }),
    ).resolves.toBeDefined();
    const rpIdHash = await sha256(new TextEncoder().encode("app.example")),
      wrongHash = new Uint8Array(rpIdHash);
    wrongHash[1] = (Number(wrongHash[1]) + 1) % 256;
    const x = base64UrlDecode(String(auth.publicJwk.x)),
      y = base64UrlDecode(String(auth.publicJwk.y)),
      cose = cborEncode(
        new Map<number, unknown>([
          [1, 2],
          [3, -7],
          [-2, x],
          [-3, y],
        ]),
      ),
      authData = new Uint8Array([
        ...wrongHash,
        0x45,
        0,
        0,
        0,
        1,
        ...new Uint8Array(16),
        0,
        auth.credentialId.length,
        ...auth.credentialId,
        ...cose,
      ]),
      attestation = attestationObject(authData);
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: {
          ...good,
          attestationObject: attestation,
        },
      }),
    ).rejects.toThrow("rpIdHash does not match");
  });
});

describe("mutation selection anchors", () => {
  it("anchors cbor, sign count, cookie errors, and version ttl", async () => {
    expect(() => decodeCbor(new Uint8Array([192, 1]))).toThrow("CBOR major type 6");
    const auth = await makeAuthenticator(),
      credential = await verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: await registration(auth, "c"),
      });
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential: { ...credential, signCount: 5 },
        policy,
        response: await assertion(auth, "c2", 0),
      }),
    ).resolves.toEqual({ signCount: 0 });
    expect(() =>
      createSessionManager({
        cookieName: "bad name",
        secret: "s".repeat(32),
        store: createMemorySessionStore(),
      }),
    ).toThrow('cookie name "bad name" must be an RFC 6265 token');
    expect(() =>
      createSessionManager({
        sameSite: "None" as never,
        secret: "s".repeat(32),
        store: createMemorySessionStore(),
      }),
    ).toThrow('sameSite must be "Lax" or "Strict"');

    const baseStore = createMemorySessionStore<{ userId: string; version: number }>(),
      ttls: (number | undefined)[] = [],
      store = {
        ...baseStore,
        set: async (
          id: string,
          data: { userId: string; version: number },
          options?: { ttlSeconds?: number },
        ) => {
          ttls.push(options?.ttlSeconds);
          await baseStore.set(id, data, options);
        },
      },
      manager = createSessionManager({
        secret: "s".repeat(32),
        store,
        ttlSeconds: 3600,
        version: {
          current: async () => 2,
          of: (data) => data.version,
          refresh: async (data) => ({ ...data, version: 2 }),
        },
      }),
      issued = await manager.createSession({ userId: "u", version: 1 }),
      cookie = String(issued.setCookie.split(";")[0]),
      read = await manager.readSession(
        new Request("http://localhost/", { headers: { cookie } }),
        {},
      );
    expect(read?.data.version).toBe(2);
    expect(ttls.at(-1)).toBeGreaterThan(3500);
    expect(ttls.at(-1)).toBeLessThanOrEqual(3600);
  });
});
