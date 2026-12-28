import { base64UrlDecode, base64UrlEncode, isRecord, sha256Bytes } from "./auth-state.ts";
import { decodeCbor, type CborValue } from "./cbor.ts";

export interface PasskeyPolicy {
  origins: readonly string[];
  requireUserVerification?: boolean | undefined;
  rpId: string;
  rpName?: string | undefined;
}

export interface PasskeyCredential {
  id: string;
  publicKeyJwk: JsonWebKey;
  signCount: number;
}

export interface PasskeyRegistrationResponse {
  attestationObject: string;
  clientDataJSON: string;
  id: string;
}

export interface PasskeyAssertionResponse {
  authenticatorData: string;
  clientDataJSON: string;
  id: string;
  signature: string;
  userHandle?: string | null | undefined;
}

function decodeField(name: string, value: string): Uint8Array {
  const bytes = base64UrlDecode(value);
  if (bytes === null) {
    throw new Error(`${name} must be base64url`);
  }
  return bytes;
}

function parseClientData(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new Error("client data must be an object");
  }
}

async function checkClientData(args: {
  challenge: string;
  clientDataJSON: string;
  policy: PasskeyPolicy;
  type: string;
}): Promise<Uint8Array> {
  const bytes = decodeField("clientDataJSON", args.clientDataJSON);
  const parsed = parseClientData(bytes);
  if (!isRecord(parsed)) {
    throw new Error("client data must be an object");
  }
  if (
    typeof parsed.type !== "string" ||
    typeof parsed.challenge !== "string" ||
    typeof parsed.origin !== "string"
  ) {
    throw new TypeError("client data must carry type, challenge, and origin");
  }
  if (parsed.type !== args.type) {
    throw new Error(`client data type must be "${args.type}"`);
  }
  if (parsed.challenge !== args.challenge) {
    throw new Error("client data challenge does not match the issued challenge");
  }
  if (!args.policy.origins.includes(parsed.origin)) {
    throw new Error(
      `client data origin ${parsed.origin} is not one of the allowed origins: ${args.policy.origins.join(", ")}`,
    );
  }
  return bytes;
}

interface AuthData {
  attestedCredentialId: Uint8Array | null;
  coseKey: CborValue | null;
  flags: number;
  signCount: number;
}

async function parseAuthData(authData: Uint8Array, policy: PasskeyPolicy): Promise<AuthData> {
  if (authData.length < 37) {
    throw new Error("authenticator data must be at least 37 bytes");
  }
  const expectedHash = await sha256Bytes(new TextEncoder().encode(policy.rpId));
  let difference = 0;
  for (let index = 0; index < 32; index += 1) {
    difference |= (authData[index] as number) ^ (expectedHash[index] as number);
  }
  if (difference !== 0) {
    throw new Error("authenticator data rpIdHash does not match the relying party id");
  }
  const flags = authData[32] as number;
  if ((flags & 0x01) === 0) {
    throw new Error("authenticator data does not assert user presence");
  }
  if (policy.requireUserVerification === true && (flags & 0x04) === 0) {
    throw new Error("authenticator data does not assert user verification");
  }
  const signCount =
    ((authData[33] as number) << 24) |
    ((authData[34] as number) << 16) |
    ((authData[35] as number) << 8) |
    (authData[36] as number);
  if ((flags & 0x40) === 0) {
    return { attestedCredentialId: null, coseKey: null, flags, signCount: signCount >>> 0 };
  }
  if (authData.length < 55) {
    throw new Error("attested credential data must be at least 55 bytes");
  }
  const credentialIdLength = ((authData[53] as number) << 8) | (authData[54] as number);
  if (authData.length < 55 + credentialIdLength) {
    throw new Error("attested credential id is truncated");
  }
  const attestedCredentialId = authData.slice(55, 55 + credentialIdLength),
    coseKey = decodeCbor(authData.slice(55 + credentialIdLength)).value;
  return { attestedCredentialId, coseKey, flags, signCount: signCount >>> 0 };
}

function coseBytes(map: Map<number | string, CborValue>, key: number): Uint8Array | null {
  const value = map.get(key);
  return value instanceof Uint8Array ? value : null;
}

function publicKeyJwk(coseKey: CborValue | null): JsonWebKey {
  if (!(coseKey instanceof Map)) {
    throw new TypeError("credential public key must be a COSE map");
  }
  const keyType = coseKey.get(1),
    algorithm = coseKey.get(3);
  if (keyType === 2 && algorithm === -7) {
    const x = coseBytes(coseKey, -2),
      y = coseBytes(coseKey, -3);
    if (x === null || y === null) {
      throw new Error("ES256 credential public key must carry x and y coordinates");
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
    const modulus = coseBytes(coseKey, -1),
      exponent = coseBytes(coseKey, -2);
    if (modulus === null || exponent === null) {
      throw new Error("RS256 credential public key must carry modulus and exponent");
    }
    return {
      alg: "RS256",
      e: base64UrlEncode(exponent),
      ext: true,
      key_ops: ["verify"],
      kty: "RSA",
      n: base64UrlEncode(modulus),
    };
  }
  throw new Error("unsupported credential public key type or algorithm");
}

export async function verifyPasskeyRegistration(args: {
  challenge: string;
  policy: PasskeyPolicy;
  response: PasskeyRegistrationResponse;
}): Promise<PasskeyCredential> {
  await checkClientData({
    challenge: args.challenge,
    clientDataJSON: args.response.clientDataJSON,
    policy: args.policy,
    type: "webauthn.create",
  });
  const attestationBytes = decodeField("attestationObject", args.response.attestationObject),
    attestation = decodeCbor(attestationBytes).value;
  if (!(attestation instanceof Map)) {
    throw new TypeError("attestation object must be a CBOR map");
  }
  if (attestation.get("fmt") !== "none") {
    throw new Error('attestation format must be "none"');
  }
  const statement = attestation.get("attStmt");
  if (!(statement instanceof Map) || statement.size > 0) {
    throw new Error("attestation statement must be an empty map");
  }
  const authDataBytes = attestation.get("authData");
  if (!(authDataBytes instanceof Uint8Array)) {
    throw new TypeError("attestation object must carry authData bytes");
  }
  const authData = await parseAuthData(authDataBytes, args.policy);
  if (authData.attestedCredentialId === null) {
    throw new Error("registration did not carry attested credential data");
  }
  const id = base64UrlEncode(authData.attestedCredentialId);
  if (args.response.id !== id) {
    throw new Error("credential id does not match the attested credential id");
  }
  return { id, publicKeyJwk: publicKeyJwk(authData.coseKey), signCount: authData.signCount };
}

function derInteger(bytes: Uint8Array, offset: number): [Uint8Array, number] | null {
  if (bytes[offset] !== 0x02) {
    return null;
  }
  const length = bytes[offset + 1] as number;
  if (length === 0 || offset + 2 + length > bytes.length) {
    return null;
  }
  let value = bytes.slice(offset + 2, offset + 2 + length);
  if ((value[0] as number) >= 0x80) {
    return null;
  }
  if (value.length > 1 && value[0] === 0) {
    if ((value[1] as number) < 0x80) {
      return null;
    }
    value = value.slice(1);
  }
  if (value.length > 32) {
    return null;
  }
  const padded = new Uint8Array(32);
  padded.set(value, 32 - value.length);
  return [padded, offset + 2 + length];
}

function malformedDer(): Error {
  return new Error("assertion signature must be a DER encoded ECDSA signature");
}

function derToRawSignature(signature: Uint8Array): Uint8Array {
  if (signature[0] !== 0x30 || signature[1] !== signature.length - 2) {
    throw malformedDer();
  }
  const first = derInteger(signature, 2);
  if (first === null) {
    throw malformedDer();
  }
  const second = derInteger(signature, first[1]);
  if (second === null || second[1] !== signature.length) {
    throw malformedDer();
  }
  return new Uint8Array([...first[0], ...second[0]]);
}

async function verifySignature(
  jwk: JsonWebKey,
  signature: Uint8Array,
  signed: Uint8Array,
): Promise<boolean> {
  if (jwk.kty === "EC") {
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify(
      { hash: "SHA-256", name: "ECDSA" },
      key,
      derToRawSignature(signature) as BufferSource,
      signed as BufferSource,
    );
  }
  if (jwk.kty === "RSA") {
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { hash: "SHA-256", name: "RSASSA-PKCS1-v1_5" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      key,
      signature as BufferSource,
      signed as BufferSource,
    );
  }
  throw new Error("unsupported credential public key type");
}

export async function verifyPasskeyAssertion(args: {
  challenge: string;
  credential: PasskeyCredential;
  policy: PasskeyPolicy;
  response: PasskeyAssertionResponse;
}): Promise<{ signCount: number }> {
  if (args.response.id !== args.credential.id) {
    throw new Error("credential id does not match the stored credential");
  }
  const clientData = await checkClientData({
      challenge: args.challenge,
      clientDataJSON: args.response.clientDataJSON,
      policy: args.policy,
      type: "webauthn.get",
    }),
    authDataBytes = decodeField("authenticatorData", args.response.authenticatorData),
    signature = decodeField("signature", args.response.signature),
    authData = await parseAuthData(authDataBytes, args.policy);
  if (
    authData.signCount !== 0 &&
    args.credential.signCount !== 0 &&
    authData.signCount <= args.credential.signCount
  ) {
    throw new Error("authenticator sign count did not increase");
  }
  const signed = new Uint8Array([...authDataBytes, ...(await sha256Bytes(clientData))]),
    jwk = args.credential.publicKeyJwk;
  const verified = await verifySignature(jwk, signature, signed);
  if (!verified) {
    throw new Error("assertion signature does not verify");
  }
  return { signCount: authData.signCount };
}

function parsePasskeyOrigin(origin: string): URL {
  try {
    return new URL(origin);
  } catch {
    throw new Error(`passkey policy origin ${JSON.stringify(origin)} must be an absolute URL`);
  }
}

function assertPasskeyOrigin(origin: string): void {
  const url = parsePasskeyOrigin(origin);
  const local =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error(
      `passkey policy origin ${JSON.stringify(origin)} must be an https origin without a path`,
    );
  }
}

export function assertPasskeyPolicy(policy: PasskeyPolicy): PasskeyPolicy {
  if (
    !isRecord(policy) ||
    typeof policy.rpId !== "string" ||
    policy.rpId.trim() === "" ||
    (policy.rpName !== undefined &&
      (typeof policy.rpName !== "string" || policy.rpName.trim() === "")) ||
    (policy.requireUserVerification !== undefined &&
      typeof policy.requireUserVerification !== "boolean") ||
    !Array.isArray(policy.origins) ||
    policy.origins.length === 0
  ) {
    throw new Error(
      "passkey policy must declare a non-empty rpId, a non-empty rpName when declared, and origins must list at least one origin",
    );
  }
  for (const origin of policy.origins) {
    assertPasskeyOrigin(origin);
  }
  return policy;
}
