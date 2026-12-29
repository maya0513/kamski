import { describe, expect, it } from "vite-plus/test";
import { base64UrlEncode } from "./auth-state.ts";
import { decodeCbor } from "./cbor.ts";
import {
  assertPasskeyPolicy,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
} from "./passkey.ts";
import {
  assertion,
  attestationObject,
  cborEncode,
  makeAuthenticator,
  policy,
  registration,
  sha256,
} from "./passkey.test-helpers.ts";

describe("cbor simple values", () => {
  it("decodes false, true, and null with an empty rest", () => {
    expect(decodeCbor(new Uint8Array([244]))).toEqual({ rest: new Uint8Array([]), value: false });
    expect(decodeCbor(new Uint8Array([245, 1]))).toEqual({
      rest: new Uint8Array([1]),
      value: true,
    });
    expect(decodeCbor(new Uint8Array([246]))).toEqual({ rest: new Uint8Array([]), value: null });
  });

  it("rejects tag heads and simple values outside 20 to 22", () => {
    expect(() => decodeCbor(new Uint8Array([212]))).toThrow("CBOR major type 6 is not supported");
    expect(() => decodeCbor(new Uint8Array([213]))).toThrow("CBOR major type 6 is not supported");
    expect(() => decodeCbor(new Uint8Array([243]))).toThrow("CBOR major type 7 is not supported");
    expect(() => decodeCbor(new Uint8Array([247]))).toThrow("CBOR major type 7 is not supported");
  });
});

describe("passkey client data fields", () => {
  it("requires type, challenge, and origin to each be a string", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "c"),
      cases = [
        { challenge: "c", origin: "https://app.example", type: 1 },
        { challenge: 1, origin: "https://app.example", type: "webauthn.create" },
        { challenge: "c", origin: 1, type: "webauthn.create" },
      ];
    await Promise.all(
      cases.map(async (data) => {
        const encoded = new TextEncoder().encode(JSON.stringify(data)),
          clientDataJSON = base64UrlEncode(encoded);
        await expect(
          verifyPasskeyRegistration({
            challenge: "c",
            policy,
            response: { ...good, clientDataJSON },
          }),
        ).rejects.toThrow(TypeError);
      }),
    );
  });
});

describe("passkey attested credential boundaries", () => {
  it("names the missing COSE key at exactly 55 bytes and at the credential id end", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "c"),
      rpIdHash = await sha256(new TextEncoder().encode("app.example")),
      build = (credentialIdLength: number, credentialId: Uint8Array): string => {
        const authData = new Uint8Array([
          ...rpIdHash,
          69,
          0,
          0,
          0,
          1,
          ...new Uint8Array(16),
          Math.floor(credentialIdLength / 256),
          credentialIdLength % 256,
          ...credentialId,
        ]);
        return attestationObject(authData);
      },
      emptyId = build(0, new Uint8Array([])),
      fourByteId = build(4, new Uint8Array([1, 2, 3, 4]));
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...good, attestationObject: emptyId },
      }),
    ).rejects.toThrow("CBOR data ends before the value is complete");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...good, attestationObject: fourByteId },
      }),
    ).rejects.toThrow("CBOR data ends before the value is complete");
  });

  it("marks the RSA public key JWK extractable", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "c"),
      rpIdHash = await sha256(new TextEncoder().encode("app.example")),
      cose = cborEncode(
        new Map<number, unknown>([
          [1, 3],
          [3, -257],
          [-1, new Uint8Array([1, 2, 3])],
          [-2, new Uint8Array([1, 0, 1])],
        ]),
      ),
      authData = new Uint8Array([
        ...rpIdHash,
        69,
        0,
        0,
        0,
        1,
        ...new Uint8Array(16),
        0,
        auth.credentialId.length,
        ...auth.credentialId,
        ...cose,
      ]);
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...good, attestationObject: attestationObject(authData) },
      }),
    ).resolves.toMatchObject({ publicKeyJwk: { e: "AQAB", ext: true, kty: "RSA", n: "AQID" } });
  });
});

describe("passkey assertion signature encoding", () => {
  it("distinguishes a zero-length DER integer from a zero integer", async () => {
    const auth = await makeAuthenticator(),
      good = await assertion(auth, "c"),
      credential = {
        id: good.id,
        publicKeyJwk: auth.publicJwk,
        signCount: 1,
      },
      zeroLength = base64UrlEncode(new Uint8Array([48, 5, 2, 0, 2, 1, 1])),
      zeroValue = base64UrlEncode(new Uint8Array([48, 6, 2, 1, 0, 2, 1, 1]));
    await expect(
      verifyPasskeyAssertion({
        challenge: "c",
        credential,
        policy,
        response: {
          ...good,
          signature: zeroLength,
        },
      }),
    ).rejects.toThrow("assertion signature must be a DER encoded ECDSA signature");
    await expect(
      verifyPasskeyAssertion({
        challenge: "c",
        credential,
        policy,
        response: {
          ...good,
          signature: zeroValue,
        },
      }),
    ).rejects.toThrow("assertion signature does not verify");
  });

  it("accepts a zero sign count against a stored nonzero count", async () => {
    const auth = await makeAuthenticator(),
      good = await assertion(auth, "c", 0);
    await expect(
      verifyPasskeyAssertion({
        challenge: "c",
        credential: { id: good.id, publicKeyJwk: auth.publicJwk, signCount: 5 },
        policy,
        response: good,
      }),
    ).resolves.toEqual({ signCount: 0 });
  });
});

describe("passkey policy origins", () => {
  it("names an origin that is not an absolute URL", () => {
    expect(() => assertPasskeyPolicy({ origins: ["not a url"], rpId: "app.example" })).toThrow(
      'passkey policy origin "not a url" must be an absolute URL',
    );
  });

  it("rejects paths, queries, fragments, and userinfo in origins", () => {
    for (const origin of [
      "https://app.example/path",
      "https://app.example?x=1",
      "https://app.example#frag",
      "https://user@app.example",
      "https://user:pass@app.example",
      "https://:pass@app.example",
      "http://app.example",
      "ftp://localhost",
    ]) {
      expect(() => assertPasskeyPolicy({ origins: [origin], rpId: "app.example" })).toThrow(
        `passkey policy origin ${JSON.stringify(origin)} must be an https origin without a path`,
      );
    }
    expect(assertPasskeyPolicy({ origins: ["http://localhost:3000"], rpId: "localhost" })).toEqual({
      origins: ["http://localhost:3000"],
      rpId: "localhost",
    });
    expect(assertPasskeyPolicy({ origins: ["http://127.0.0.1:3000"], rpId: "127.0.0.1" })).toEqual({
      origins: ["http://127.0.0.1:3000"],
      rpId: "127.0.0.1",
    });
    expect(assertPasskeyPolicy({ origins: ["http://[::1]:3000"], rpId: "::1" })).toEqual({
      origins: ["http://[::1]:3000"],
      rpId: "::1",
    });
  });

  it("rejects a blank rpId, a non-string rpName, and a non-record policy", () => {
    const message =
      "passkey policy must declare a non-empty rpId, a non-empty rpName when declared, and origins must list at least one origin";
    expect(() => assertPasskeyPolicy({ origins: ["https://app.example"], rpId: " " })).toThrow(
      message,
    );
    expect(() =>
      assertPasskeyPolicy({
        origins: ["https://app.example"],
        rpId: "app.example",
        rpName: 1 as never,
      }),
    ).toThrow(message);
    expect(() => assertPasskeyPolicy(null as never)).toThrow(message);
    expect(() =>
      assertPasskeyPolicy({ origins: ["https://app.example"], rpId: 1 as never }),
    ).toThrow(message);
  });
});
