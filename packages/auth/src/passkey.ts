import { base64UrlDecode, base64UrlEncode } from "./auth-state.ts";
import { decodeCbor, type CborValue } from "./cbor.ts";

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export interface PasskeyCredential {
  id: string;
  publicKeyJwk: JsonWebKey;
  signCount: number;
}

export interface PasskeyPolicy {
  origins: readonly string[];
  requireUserVerification?: boolean;
  rpId: string;
}

interface ClientData {
  challenge: string;
  origin: string;
  type: string;
}

interface AuthenticatorData {
  attestedCredentialId: string | null;
  flags: number;
  publicKeyJwk: JsonWebKey | null;
  rpIdHash: Uint8Array;
  signCount: number;
}

function parseClientData(bytes: Uint8Array): ClientData {
  const parsed: unknown = JSON.parse(decoder.decode(bytes));
  if (typeof parsed !== "object" || parsed === null) {
    throw new TypeError("client data must be an object");
  }
  const record = parsed as Record<string, unknown>;
  if (
    typeof record.type !== "string" ||
    typeof record.challenge !== "string" ||
    typeof record.origin !== "string"
  ) {
    throw new TypeError("client data must carry type, challenge, and origin");
  }
  return { challenge: record.challenge, origin: record.origin, type: record.type };
}

function coseToJwk(cose: CborValue): JsonWebKey {
  if (!(cose instanceof Map)) {
    throw new TypeError("credential public key must be a COSE map");
  }
  const keyType = cose.get(1),
    algorithm = cose.get(3);
  if (keyType === 2 && algorithm === -7) {
    const x = cose.get(-2),
      y = cose.get(-3);
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array)) {
      throw new TypeError("ES256 credential public key must carry x and y coordinates");
    }
    return {
      alg: "ES256",
      crv: "P-256",
      ext: true,
      key_ops: ["verify"],
      kty: "EC",
      x: base64UrlEncode(x),
      y: base64UrlEncode(y),
    };
  }
  if (keyType === 3 && algorithm === -257) {
    const n = cose.get(-1),
      e = cose.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) {
      throw new TypeError("RS256 credential public key must carry modulus and exponent");
    }
    return {
      alg: "RS256",
      e: base64UrlEncode(e),
      ext: true,
      key_ops: ["verify"],
      kty: "RSA",
      n: base64UrlEncode(n),
    };
  }
  throw new TypeError("unsupported credential public key: ES256 and RS256 are supported");
}

function parseAuthenticatorData(bytes: Uint8Array): AuthenticatorData {
  if (bytes.length < 37) {
    throw new TypeError(
      `authenticator data must be at least 37 bytes: received ${bytes.length} bytes`,
    );
  }
  const rpIdHash = bytes.slice(0, 32),
    flags = bytes[32] as number,
    signCount =
      (bytes[33] as number) * 2 ** 24 +
      ((bytes[34] as number) << 16) +
      ((bytes[35] as number) << 8) +
      (bytes[36] as number);
  let attestedCredentialId: string | null = null,
    publicKeyJwk: JsonWebKey | null = null;
  if ((flags & 0x40) !== 0) {
    if (bytes.length < 55) {
      throw new TypeError(
        `attested credential data must be at least 55 bytes: received ${bytes.length} bytes`,
      );
    }
    const credentialIdLength = ((bytes[53] as number) << 8) | (bytes[54] as number),
      credentialId = bytes.slice(55, 55 + credentialIdLength);
    if (credentialId.length !== credentialIdLength) {
      throw new TypeError(
        `attested credential id is truncated: the declared id length is ${credentialIdLength} bytes`,
      );
    }
    attestedCredentialId = base64UrlEncode(credentialId);
    publicKeyJwk = coseToJwk(decodeCbor(bytes.slice(55 + credentialIdLength)).value);
  }
  return { attestedCredentialId, flags, publicKeyJwk, rpIdHash, signCount };
}

async function assertCeremony(args: {
  authData: AuthenticatorData;
  challenge: string;
  clientData: ClientData;
  expectedType: string;
  policy: PasskeyPolicy;
}): Promise<void> {
  const { authData, challenge, clientData, expectedType, policy } = args;
  if (clientData.type !== expectedType) {
    throw new TypeError(`client data type must be ${JSON.stringify(expectedType)}`);
  }
  if (clientData.challenge !== challenge) {
    throw new TypeError("client data challenge does not match the issued challenge");
  }
  if (!policy.origins.includes(clientData.origin)) {
    throw new TypeError(
      `client data origin ${JSON.stringify(clientData.origin)} is not one of the allowed origins: ${policy.origins.join(", ")}`,
    );
  }
  const expectedHash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(policy.rpId)),
  );
  if (!authData.rpIdHash.every((byte, index) => byte === expectedHash[index])) {
    throw new TypeError("authenticator data rpIdHash does not match the relying party id");
  }
  if ((authData.flags & 0x01) === 0) {
    throw new TypeError("authenticator did not report user presence");
  }
  if (policy.requireUserVerification === true && (authData.flags & 0x04) === 0) {
    throw new TypeError("authenticator did not report user verification");
  }
}

function decodeField(value: string, name: string): Uint8Array {
  const bytes = base64UrlDecode(value);
  if (bytes === null) {
    throw new TypeError(`${name} must be base64url`);
  }
  return bytes;
}

export interface RegistrationResponse {
  attestationObject: string;
  clientDataJSON: string;
  id: string;
}

export async function verifyPasskeyRegistration(args: {
  challenge: string;
  policy: PasskeyPolicy;
  response: RegistrationResponse;
}): Promise<PasskeyCredential> {
  const clientDataBytes = decodeField(args.response.clientDataJSON, "clientDataJSON"),
    attestationBytes = decodeField(args.response.attestationObject, "attestationObject"),
    attestation = decodeCbor(attestationBytes).value;
  if (!(attestation instanceof Map)) {
    throw new TypeError("attestation object must be a CBOR map");
  }
  if (attestation.get("fmt") !== "none") {
    throw new TypeError(
      'attestation format must be "none": kamski does not verify attestation statements',
    );
  }
  const attStmt = attestation.get("attStmt");
  if (!(attStmt instanceof Map) || attStmt.size > 0) {
    throw new TypeError('attestation statement must be an empty map for format "none"');
  }
  const authDataBytes = attestation.get("authData");
  if (!(authDataBytes instanceof Uint8Array)) {
    throw new TypeError("attestation object must carry authData bytes");
  }
  const authData = parseAuthenticatorData(authDataBytes);
  await assertCeremony({
    authData,
    challenge: args.challenge,
    clientData: parseClientData(clientDataBytes),
    expectedType: "webauthn.create",
    policy: args.policy,
  });
  if (authData.attestedCredentialId === null || authData.publicKeyJwk === null) {
    throw new TypeError("attestation did not carry attested credential data");
  }
  if (authData.attestedCredentialId !== args.response.id) {
    throw new TypeError("credential id does not match the attested credential data");
  }
  return {
    id: authData.attestedCredentialId,
    publicKeyJwk: authData.publicKeyJwk,
    signCount: authData.signCount,
  };
}

export interface AssertionResponse {
  authenticatorData: string;
  clientDataJSON: string;
  id: string;
  signature: string;
  userHandle?: string | null;
}

function malformedDerSignature(): TypeError {
  return new TypeError("assertion signature must be a DER encoded ECDSA signature");
}

function derSignatureToRaw(signature: Uint8Array): Uint8Array {
  if (signature.length < 8 || signature[0] !== 0x30 || signature[1] !== signature.length - 2) {
    throw malformedDerSignature();
  }
  const readInteger = (offset: number): { bytes: Uint8Array; next: number } => {
    if (signature[offset] !== 0x02) {
      throw malformedDerSignature();
    }
    const length = signature[offset + 1] as number,
      start = offset + 2,
      end = start + length;
    if (length === 0 || end > signature.length) {
      throw malformedDerSignature();
    }
    let bytes = signature.slice(start, end);
    if ((bytes[0] as number) >= 0x80) {
      throw malformedDerSignature();
    }
    if (bytes.length > 1 && bytes[0] === 0) {
      if ((bytes[1] as number) < 0x80) {
        throw malformedDerSignature();
      }
      bytes = bytes.slice(1);
    }
    if (bytes.length > 32) {
      throw malformedDerSignature();
    }
    const padded = new Uint8Array(32);
    padded.set(bytes, 32 - bytes.length);
    return { bytes: padded, next: end };
  };
  const r = readInteger(2),
    s = readInteger(r.next);
  if (s.next !== signature.length) {
    throw malformedDerSignature();
  }
  return new Uint8Array([...r.bytes, ...s.bytes]);
}

async function importVerifyKey(
  jwk: JsonWebKey,
): Promise<{ algorithm: AlgorithmIdentifier | RsaPssParams | EcdsaParams; key: CryptoKey }> {
  if (jwk.kty === "EC") {
    return {
      algorithm: { hash: "SHA-256", name: "ECDSA" },
      key: await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      ),
    };
  }
  if (jwk.kty === "RSA") {
    return {
      algorithm: { name: "RSASSA-PKCS1-v1_5" },
      key: await crypto.subtle.importKey(
        "jwk",
        jwk,
        { hash: "SHA-256", name: "RSASSA-PKCS1-v1_5" },
        false,
        ["verify"],
      ),
    };
  }
  throw new TypeError("unsupported credential public key type: ES256 and RS256 are supported");
}

export async function verifyPasskeyAssertion(args: {
  challenge: string;
  credential: PasskeyCredential;
  policy: PasskeyPolicy;
  response: AssertionResponse;
}): Promise<{ signCount: number }> {
  if (args.response.id !== args.credential.id) {
    throw new TypeError("assertion credential id does not match the stored credential");
  }
  const clientDataBytes = decodeField(args.response.clientDataJSON, "clientDataJSON"),
    authDataBytes = decodeField(args.response.authenticatorData, "authenticatorData"),
    signature = decodeField(args.response.signature, "signature"),
    authData = parseAuthenticatorData(authDataBytes);
  await assertCeremony({
    authData,
    challenge: args.challenge,
    clientData: parseClientData(clientDataBytes),
    expectedType: "webauthn.get",
    policy: args.policy,
  });
  if (
    authData.signCount !== 0 &&
    args.credential.signCount !== 0 &&
    authData.signCount <= args.credential.signCount
  ) {
    throw new TypeError("assertion sign count did not increase");
  }
  const clientDataHash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(clientDataBytes)),
    ),
    signed = new Uint8Array(authDataBytes.length + clientDataHash.length);
  signed.set(authDataBytes);
  signed.set(clientDataHash, authDataBytes.length);
  const { algorithm, key } = await importVerifyKey(args.credential.publicKeyJwk),
    presented =
      args.credential.publicKeyJwk.kty === "EC" ? derSignatureToRaw(signature) : signature,
    valid = await crypto.subtle.verify(algorithm, key, new Uint8Array(presented), signed);
  if (!valid) {
    throw new TypeError(
      "assertion signature does not verify against the stored credential public key",
    );
  }
  return { signCount: authData.signCount };
}
