import { describe, expect, it } from "vite-plus/test";
import { verifyPasskeyAssertion, verifyPasskeyRegistration } from "./index.ts";
import { base64UrlDecode, base64UrlEncode } from "./auth-state.ts";
import { decodeCbor } from "./cbor.ts";
import {
  attestationObject,
  cborEncode,
  clientData,
  makeAuthenticator,
  policy,
  assertion,
  derEncodeSignature,
  registration,
  sha256,
} from "./passkey.test-helpers.ts";

function encodeCbor(value: unknown): string {
  return base64UrlEncode(cborEncode(value));
}

describe("passkey invalid shapes", () => {
  it("rejects malformed attestation and client data", async () => {
    const auth = await makeAuthenticator(),
      good = await registration(auth, "challenge-1"),
      encode = encodeCbor;
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: { ...good, attestationObject: encode(42) },
      }),
    ).rejects.toThrow("must be a CBOR map");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: {
          ...good,
          attestationObject: attestationObject("nope" as never),
        },
      }),
    ).rejects.toThrow("must carry authData bytes");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: {
          ...good,
          attestationObject: attestationObject(new Uint8Array(10)),
        },
      }),
    ).rejects.toThrow("must be at least 37 bytes");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: { ...good, clientDataJSON: base64UrlEncode(new TextEncoder().encode("42")) },
      }),
    ).rejects.toThrow("client data must be an object");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: {
          ...good,
          clientDataJSON: base64UrlEncode(new TextEncoder().encode("{}")),
        },
      }),
    ).rejects.toThrow("must carry type, challenge, and origin");
    await expect(
      verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: {
          ...good,
          clientDataJSON: base64UrlEncode(clientData("webauthn.get", "challenge-1")),
        },
      }),
    ).rejects.toThrow('client data type must be "webauthn.create"');
    const attested = decodeCbor(base64UrlDecode(good.attestationObject) as Uint8Array).value as Map<
        string,
        unknown
      >,
      authData = attested.get("authData") as Uint8Array,
      sig = new Map<string, unknown>([["sig", new Uint8Array(4)]]);
    await Promise.all(
      (
        [
          [attestationObject(authData, "packed"), 'attestation format must be "none"'],
          [attestationObject(authData, null), 'attestation format must be "none"'],
          [attestationObject(authData, "none", sig), "attestation statement must be an empty map"],
          [attestationObject(authData, "none", null), "attestation statement must be an empty map"],
        ] as const
      ).map(([attestation, message]) =>
        expect(
          verifyPasskeyRegistration({
            challenge: "challenge-1",
            policy,
            response: { ...good, attestationObject: attestation },
          }),
        ).rejects.toThrow(message),
      ),
    );
  });
});

describe("passkey attested data", () => {
  it("rejects missing attested data and unsupported keys", async () => {
    const auth = await makeAuthenticator();
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: await registration(auth, "c", 0x05),
      }),
    ).rejects.toThrow("did not carry attested credential data");
    const rpIdHash = await sha256(new TextEncoder().encode("app.example")),
      build = (cose: Map<number, unknown>, credentialId = auth.credentialId): string =>
        attestationObject(
          new Uint8Array([
            ...rpIdHash,
            0x45,
            0,
            0,
            0,
            1,
            ...new Uint8Array(16),
            credentialId.length >> 8,
            credentialId.length & 0xff,
            ...credentialId,
            ...cborEncode(cose),
          ]),
        ),
      base = {
        clientDataJSON: base64UrlEncode(clientData("webauthn.create", "c")),
        id: base64UrlEncode(auth.credentialId),
      };
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...base, attestationObject: build(new Map([[1, 1]])) },
      }),
    ).rejects.toThrow("unsupported credential public key");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: {
          ...base,
          attestationObject: build(
            new Map<number, unknown>([
              [1, 2],
              [3, -7],
            ]),
          ),
        },
      }),
    ).rejects.toThrow("must carry x and y");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: {
          ...base,
          attestationObject: build(
            new Map<number, unknown>([
              [1, 3],
              [3, -257],
            ]),
          ),
        },
      }),
    ).rejects.toThrow("must carry modulus and exponent");
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: {
          ...base,
          attestationObject: build(42 as never),
        },
      }),
    ).rejects.toThrow("must be a COSE map");
    const truncated = attestationObject(
      new Uint8Array([...rpIdHash, 0x45, 0, 0, 0, 1, ...new Uint8Array(16), 0, 99, 1, 2]),
    );
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...base, attestationObject: truncated },
      }),
    ).rejects.toThrow("credential id is truncated");
    const shortAttested = attestationObject(new Uint8Array([...rpIdHash, 0x45, 0, 0, 0, 1, 0, 0]));
    await expect(
      verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: { ...base, attestationObject: shortAttested },
      }),
    ).rejects.toThrow("attested credential data must be at least 55 bytes");
  });
});

describe("passkey RS256", () => {
  it("registers and authenticates an RS256 credential", async () => {
    const pair = await crypto.subtle.generateKey(
        {
          hash: "SHA-256",
          modulusLength: 2048,
          name: "RSASSA-PKCS1-v1_5",
          publicExponent: new Uint8Array([1, 0, 1]),
        },
        true,
        ["sign", "verify"],
      ),
      jwk = await crypto.subtle.exportKey("jwk", pair.publicKey),
      credentialId = crypto.getRandomValues(new Uint8Array(16)),
      rpIdHash = await sha256(new TextEncoder().encode("app.example")),
      cose = cborEncode(
        new Map<number, unknown>([
          [1, 3],
          [3, -257],
          [-1, base64UrlDecode(jwk.n as string)],
          [-2, base64UrlDecode(jwk.e as string)],
        ]),
      ),
      authData = new Uint8Array([
        ...rpIdHash,
        0x45,
        0,
        0,
        0,
        0,
        ...new Uint8Array(16),
        0,
        credentialId.length,
        ...credentialId,
        ...cose,
      ]),
      credential = await verifyPasskeyRegistration({
        challenge: "c",
        policy,
        response: {
          attestationObject: base64UrlEncode(
            cborEncode(
              new Map<string, unknown>([
                ["fmt", "none"],
                ["attStmt", new Map()],
                ["authData", authData],
              ]),
            ),
          ),
          clientDataJSON: base64UrlEncode(clientData("webauthn.create", "c")),
          id: base64UrlEncode(credentialId),
        },
      });
    expect(credential.publicKeyJwk.kty).toBe("RSA");
    const assertionAuthData = new Uint8Array([...rpIdHash, 0x05, 0, 0, 0, 0]),
      data = clientData("webauthn.get", "c2"),
      signed = new Uint8Array([...assertionAuthData, ...(await sha256(data))]),
      signature = new Uint8Array(
        await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, pair.privateKey, signed),
      );
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential,
        policy,
        response: {
          authenticatorData: base64UrlEncode(assertionAuthData),
          clientDataJSON: base64UrlEncode(data),
          id: credential.id,
          signature: base64UrlEncode(signature),
        },
      }),
    ).resolves.toEqual({ signCount: 0 });
    await expect(
      verifyPasskeyAssertion({
        challenge: "c2",
        credential: { ...credential, publicKeyJwk: { kty: "oct" } },
        policy,
        response: {
          authenticatorData: base64UrlEncode(assertionAuthData),
          clientDataJSON: base64UrlEncode(data),
          id: credential.id,
          signature: base64UrlEncode(signature),
        },
      }),
    ).rejects.toThrow("unsupported credential public key type");
  });
});

describe("passkey DER signatures", () => {
  it("rejects malformed DER encodings and accepts a short integer", async () => {
    const auth = await makeAuthenticator(),
      credential = await verifyPasskeyRegistration({
        challenge: "challenge-1",
        policy,
        response: await registration(auth, "challenge-1"),
      }),
      good = await assertion(auth, "challenge-2", 2),
      malformed: Uint8Array[] = [
        new Uint8Array(64),
        new Uint8Array([0x30, 7, 0x02, 1, 1, 0x02, 1, 1, 0]),
        new Uint8Array([0x30, 6, 0x03, 1, 1, 0x02, 1, 1]),
        new Uint8Array([0x30, 6, 0x02, 0, 0x02, 1, 1, 0]),
        new Uint8Array([0x30, 7, 0x02, 2, 0x80, 1, 0x02, 1, 1]),
        new Uint8Array([0x30, 7, 0x02, 2, 0x81, 1, 0x02, 1, 1]),
        new Uint8Array([0x30, 8, 0x02, 3, 0, 0, 1, 0x02, 1, 1]),
        derEncodeSignature(
          new Uint8Array([...new Uint8Array(32).fill(1), ...new Uint8Array(32).fill(2)]),
        ),
      ];
    await Promise.all(
      malformed.slice(0, 7).map((signature) =>
        expect(
          verifyPasskeyAssertion({
            challenge: "challenge-2",
            credential,
            policy,
            response: { ...good, signature: base64UrlEncode(signature) },
          }),
        ).rejects.toThrow("DER encoded ECDSA signature"),
      ),
    );
    await expect(
      verifyPasskeyAssertion({
        challenge: "challenge-2",
        credential,
        policy,
        response: { ...good, signature: base64UrlEncode(malformed[7] as Uint8Array) },
      }),
    ).rejects.toThrow("signature does not verify");
    const oversized = new Uint8Array([
      0x30,
      40,
      0x02,
      34,
      1,
      ...new Uint8Array(33).fill(1),
      0x02,
      1,
      1,
    ]);
    oversized[1] = oversized.length - 2;
    await expect(
      verifyPasskeyAssertion({
        challenge: "challenge-2",
        credential,
        policy,
        response: { ...good, signature: base64UrlEncode(oversized) },
      }),
    ).rejects.toThrow("DER encoded ECDSA signature");
    await expect(
      verifyPasskeyAssertion({
        challenge: "challenge-2",
        credential: { ...credential, signCount: 5 },
        policy,
        response: good,
      }),
    ).rejects.toThrow("authenticator sign count did not increase");
  });
});

describe("passkey DER integer length", () => {
  it("rejects a zero-length DER integer as malformed", async () => {
    const auth = await makeAuthenticator();
    const credential = await verifyPasskeyRegistration({
      challenge: "challenge-1",
      policy,
      response: await registration(auth, "challenge-1"),
    });
    const good = await assertion(auth, "challenge-2");
    await expect(
      verifyPasskeyAssertion({
        challenge: "challenge-2",
        credential,
        policy,
        response: {
          ...good,
          signature: base64UrlEncode(new Uint8Array([0x30, 7, 2, 0, 2, 3, 1, 1, 1])),
        },
      }),
    ).rejects.toThrow("assertion signature must be a DER encoded ECDSA signature");
  });
});
