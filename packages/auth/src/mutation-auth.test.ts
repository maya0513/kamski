import { createMemorySessionStore } from "@kamski-js/stores";
import { describe, expect, it } from "vite-plus/test";
import {
  assertAuthStateTtl,
  base64UrlDecode,
  base64UrlEncode,
  sha256Base64Url,
} from "./auth-state.ts";
import { decodeCbor } from "./cbor.ts";
import {
  createSessionManager,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from "./index.ts";
import { CSRF_REQUIREMENT_OPENAPI, SESSION_REQUIREMENT_OPENAPI } from "./session-requirements.ts";
import { capRemainingMs, resolveSlidingExpiration } from "./session-sliding.ts";
import { cookieHeaderValue } from "./session-cookies.ts";
import { assertSessionVersion } from "./session-version.ts";
import { cookiePair, requestWithCookie } from "./session.test-helpers.ts";
import {
  assertion,
  cborEncode,
  makeAuthenticator,
  policy,
  registration,
  sha256,
} from "./passkey.test-helpers.ts";

describe("auth state encoding", () => {
  it("round-trips base64url and rejects invalid text", async () => {
    for (const bytes of [
      new Uint8Array([]),
      new Uint8Array([1]),
      new Uint8Array([1, 2]),
      new Uint8Array([1, 2, 3]),
      new Uint8Array([251, 255, 254]),
    ]) {
      expect(base64UrlDecode(base64UrlEncode(bytes))).toEqual(bytes);
    }
    expect(base64UrlDecode("a+b")).toBeNull();
    expect(base64UrlDecode("a/b")).toBeNull();
    expect(base64UrlDecode("a=b")).toBeNull();
    expect(base64UrlDecode("a")).toBeNull();
    expect(await sha256Base64Url("abc")).toBe("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0");
    expect(await sha256Base64Url("")).toBe("47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU");
  });

  it("accepts ttl boundaries and names invalid values", () => {
    expect(() => {
      assertAuthStateTtl("state ttl", 60);
    }).not.toThrow();
    expect(() => {
      assertAuthStateTtl("state ttl", 3600);
    }).not.toThrow();
    expect(() => {
      assertAuthStateTtl("state ttl", 59);
    }).toThrow("state ttl must be an integer from 60 to 3600");
    expect(() => {
      assertAuthStateTtl("state ttl", 3601);
    }).toThrow("state ttl must be an integer from 60 to 3600");
  });
});

describe("cbor integers", () => {
  it("decodes 32-bit arguments and nested maps exactly", () => {
    expect(decodeCbor(new Uint8Array([26, 1, 2, 3, 4])).value).toBe(16_909_060);
    expect(decodeCbor(new Uint8Array([161, 97, 97, 129, 1])).value).toEqual(new Map([["a", [1]]]));
    expect(() => decodeCbor(new Uint8Array([247]))).toThrow("CBOR major type 7");
    expect(() =>
      decodeCbor(new Uint8Array([...Array.from({ length: 65 }, () => 161), 1, 2])),
    ).toThrow("maximum depth");
  });
});

describe("passkey validation", () => {
  it("rejects mismatched key type and algorithm pairs", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "c"),
      rpIdHash = await sha256(new TextEncoder().encode("app.example")),
      build = (cose: Map<number, unknown>) => {
        const authData = new Uint8Array([
          ...rpIdHash,
          0x45,
          0,
          0,
          0,
          1,
          ...new Uint8Array(16),
          0,
          auth.credentialId.length,
          ...auth.credentialId,
          ...cborEncode(cose),
        ]);
        return base64UrlEncode(cborEncode(new Map<string, unknown>([["authData", authData]])));
      };
    await Promise.all(
      [
        new Map<number, unknown>([
          [1, 2],
          [3, -257],
          [-2, new Uint8Array(32)],
          [-3, new Uint8Array(32)],
        ]),
        new Map<number, unknown>([
          [1, 3],
          [3, -7],
          [-1, new Uint8Array(32)],
          [-2, new Uint8Array(3)],
        ]),
      ].map(async (cose) => {
        await expect(
          verifyPasskeyRegistration({
            challenge: "c",
            policy,
            response: { ...good, attestationObject: build(cose) },
          }),
        ).rejects.toThrow("unsupported credential public key");
      }),
    );
    const credential = await verifyPasskeyRegistration({
      challenge: "c",
      policy,
      response: good,
    });
    expect(credential.publicKeyJwk.ext).toBe(true);
  });

  it("checks origin, rp hash, user verification, and field names", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "c");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy: { origins: ["https://one.example", "https://two.example"], rpId: "app.example" },
        response: good,
      }),
    ).rejects.toThrow("allowed origins: https://one.example, https://two.example");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy: { ...policy, requireUserVerification: true },
        response: await registration(auth, "c", 0x41),
      }),
    ).rejects.toThrow("user verification");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...good, clientDataJSON: "!" },
      }),
    ).rejects.toThrow("clientDataJSON must be base64url");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...good, attestationObject: "!" },
      }),
    ).rejects.toThrow("attestationObject must be base64url");
    const credential = await verifyPasskeyRegistration({ challenge: "c", policy, response: good }),
      signed = await assertion(auth, "c2", 0x01_02_03_04);
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential: { ...credential, signCount: 0 },
        policy,
        response: signed,
      }),
    ).resolves.toEqual({ signCount: 0x01_02_03_04 });
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential,
        policy,
        response: { ...signed, clientDataJSON: "!" },
      }),
    ).rejects.toThrow("clientDataJSON must be base64url");
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential,
        policy,
        response: { ...signed, authenticatorData: "!" },
      }),
    ).rejects.toThrow("authenticatorData must be base64url");
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential,
        policy,
        response: { ...signed, signature: "!" },
      }),
    ).rejects.toThrow("signature must be base64url");
  });

  it("allows zero sign counts on either side", async () => {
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
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential: { ...credential, signCount: 0 },
        policy,
        response: await assertion(auth, "c2", 1),
      }),
    ).resolves.toEqual({ signCount: 1 });
  });
});

describe("session declarations", () => {
  it("keeps requirement OpenAPI descriptions and schemas", () => {
    expect(CSRF_REQUIREMENT_OPENAPI.description).toBe(
      "Requires the CSRF token header matching the session.",
    );
    expect(SESSION_REQUIREMENT_OPENAPI.description).toBe("Requires a signed-in session.");
    const csrf = CSRF_REQUIREMENT_OPENAPI.responses?.[403] as {
        description: string;
        schema: { run(value: unknown): { ok: boolean } };
      },
      session = SESSION_REQUIREMENT_OPENAPI.responses?.[401] as {
        description: string;
        schema: { run(value: unknown): { ok: boolean } };
      };
    expect(csrf.description).toBe("CSRF verification failed");
    expect(session.description).toBe("Unauthorized");
    expect(csrf.schema.run({ error: "csrf_failed" }).ok).toBe(true);
    expect(csrf.schema.run({ error: "unauthorized" }).ok).toBe(false);
    expect(session.schema.run({ error: "unauthorized" }).ok).toBe(true);
    expect(session.schema.run({ error: "csrf_failed" }).ok).toBe(false);
  });

  it("names sliding and version declaration errors", () => {
    expect(() => resolveSlidingExpiration(true, 0)).toThrow(
      "slidingExpiration requires a positive ttlSeconds",
    );
    expect(() => resolveSlidingExpiration({ renewWithinSeconds: 0 }, 60)).toThrow(
      "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds",
    );
    expect(() => resolveSlidingExpiration({ maxLifetimeSeconds: 60 }, 60)).toThrow(
      "slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds",
    );
    expect(capRemainingMs("123.abc", 1000)).toBeLessThan(0);
    expect(capRemainingMs(".abc", 1000)).toBe(0);
    expect(capRemainingMs("123.", 1000)).toBe(0);
    expect(capRemainingMs("12a.abc", 1000)).toBe(0);
    for (const version of [
      { current: () => 1, refresh: async (data: unknown) => data },
      { of: () => 1, refresh: async (data: unknown) => data },
      { current: () => 1, of: () => 1, refresh: "later" },
    ]) {
      expect(() => {
        assertSessionVersion(version as never);
      }).toThrow(
        "session version must declare of and current functions, and refresh as a function when declared",
      );
    }
    expect(() => {
      assertSessionVersion({ current: async () => 1, of: () => 1 });
    }).not.toThrow();
  });

  it("names session option errors exactly", () => {
    const store = createMemorySessionStore(),
      secret = "s".repeat(32);
    expect(() => createSessionManager({ secret: "short", store })).toThrow(
      "session secret must be at least 32 bytes",
    );
    expect(() =>
      createSessionManager({
        previousSecrets: Array.from({ length: 5 }, (_, index) => `${index}`.repeat(32)),
        secret,
        store,
      }),
    ).toThrow("previousSecrets must be an array of at most 4 secrets");
    expect(() => createSessionManager({ secret, store, ttlSeconds: 0 })).toThrow(
      "ttlSeconds must be a positive finite number",
    );
    expect(() => createSessionManager({ secret, store, ttlSeconds: Number.NaN })).toThrow(
      "ttlSeconds must be a positive finite number",
    );
  });
});

describe("passkey DER signature shape", () => {
  it("names malformed DER and lets well-formed small integers reach verification", async () => {
    const auth = await makeAuthenticator();
    const credential = await verifyPasskeyRegistration({
      challenge: "challenge-1",
      policy,
      response: await registration(auth, "challenge-1"),
    });
    const good = await assertion(auth, "challenge-2");
    const withSignature = (bytes: number[]) => ({
      challenge: "challenge-2",
      credential,
      policy,
      response: { ...good, signature: base64UrlEncode(new Uint8Array(bytes)) },
    });
    const malformed = "assertion signature must be a DER encoded ECDSA signature";
    const valid = base64UrlDecode(good.signature) ?? new Uint8Array();
    const cases: [number[], string][] = [
      [[0x31, ...valid.slice(1)], malformed],
      [[0x30, Number(valid[1]) + 1, ...valid.slice(2)], malformed],
      [[0x30, 7, 2, 0, 2, 3, 1, 1, 1], malformed],
      [[0x30, 6, 2, 1, 1, 2, 1, 1], "does not verify"],
      [[0x30, 7, 2, 2, 0, 0x80, 2, 1, 1], "does not verify"],
    ];
    await Promise.all(
      cases.map(async ([bytes, message]) => {
        await expect(verifyPasskeyAssertion(withSignature(bytes))).rejects.toThrow(message);
      }),
    );
  });
});

describe("cookie header parsing", () => {
  it("does not match a name spanning a semicolon", () => {
    expect(cookieHeaderValue("a;b=1", "a;b")).toBeUndefined();
    expect(cookieHeaderValue("a=1; b=2", "b")).toBe("2");
  });
});

describe("session version awaiting", () => {
  it("does not settle read or require until the version check settles", async () => {
    const gate = Promise.withResolvers<number>();
    const manager = createSessionManager<{ userId: string; version: number }, object>({
      secret: "session-secret-that-is-long-enough-1234",
      store: createMemorySessionStore(),
      version: { current: async () => gate.promise, of: (data) => data.version },
    });
    const { setCookie } = await manager.createSession({ userId: "u-1", version: 1 });
    const pair = cookiePair(setCookie);
    const request = requestWithCookie(pair);
    let readSettled = false;
    const reading = manager.readSession(request, {}).then((value) => {
      readSettled = true;
      return value;
    });
    let requireSettled = false;
    const requiring = manager.requireSession(request, {}, "/login").then((value) => {
      requireSettled = true;
      return value;
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(readSettled).toBe(false);
    expect(requireSettled).toBe(false);
    gate.resolve(1);
    await expect(reading).resolves.toMatchObject({ data: { userId: "u-1" } });
    await expect(requiring).resolves.toMatchObject({ session: { data: { userId: "u-1" } } });
  });
});
