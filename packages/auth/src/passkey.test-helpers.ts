import { defineRoute, type Endpoint } from "@kamski-js/backend";
import type { PasskeyCredential } from "./index.ts";
import { base64UrlDecode, base64UrlEncode } from "./auth-state.ts";

export function route(endpoint: Endpoint): ReturnType<typeof defineRoute> {
  return defineRoute({
    auth: endpoint.access.kind,
    endpoint,
    method: endpoint.method,
    path: endpoint.path,
    segments: endpoint.segments,
  });
}

export interface Ctx {
  credentials: Map<string, PasskeyCredential>;
  failures: string[];
}

export const policy = { origins: ["https://app.example"], rpId: "app.example", rpName: "App" };

function cborHead(major: number, value: number): number[] {
  if (value < 24) {
    return [(major << 5) | value];
  }
  if (value < 256) {
    return [(major << 5) | 24, value];
  }
  return [(major << 5) | 25, value >> 8, value & 0xff];
}

export function cborEncode(value: unknown): Uint8Array {
  if (typeof value === "number") {
    return new Uint8Array(value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value));
  }
  if (typeof value === "string") {
    const bytes = new TextEncoder().encode(value);
    return new Uint8Array([...cborHead(3, bytes.length), ...bytes]);
  }
  if (value instanceof Uint8Array) {
    return new Uint8Array([...cborHead(2, value.length), ...value]);
  }
  if (value instanceof Map) {
    const parts: number[] = [...cborHead(5, value.size)];
    for (const [key, entry] of value) {
      parts.push(...cborEncode(key), ...cborEncode(entry));
    }
    return new Uint8Array(parts);
  }
  throw new Error("unsupported test CBOR value");
}

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

export interface Authenticator {
  credentialId: Uint8Array;
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
}

export async function makeAuthenticator(): Promise<Authenticator> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  return {
    credentialId: crypto.getRandomValues(new Uint8Array(16)),
    privateKey: pair.privateKey,
    publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey),
  };
}

export function clientData(
  type: string,
  challenge: string,
  origin = "https://app.example",
): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ challenge, origin, type }));
}

export async function registration(
  auth: Authenticator,
  challenge: string,
  flags = 0x45,
): Promise<{ attestationObject: string; clientDataJSON: string; id: string }> {
  const x = base64UrlDecode(auth.publicJwk.x as string) as Uint8Array,
    y = base64UrlDecode(auth.publicJwk.y as string) as Uint8Array,
    cose = cborEncode(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, x],
        [-3, y],
      ]),
    ),
    rpIdHash = await sha256(new TextEncoder().encode("app.example")),
    authData = new Uint8Array([
      ...rpIdHash,
      flags,
      0,
      0,
      0,
      1,
      ...new Uint8Array(16),
      auth.credentialId.length >> 8,
      auth.credentialId.length & 0xff,
      ...auth.credentialId,
      ...cose,
    ]),
    attestation = cborEncode(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
  return {
    attestationObject: base64UrlEncode(attestation),
    clientDataJSON: base64UrlEncode(clientData("webauthn.create", challenge)),
    id: base64UrlEncode(auth.credentialId),
  };
}

function derInteger(bytes: Uint8Array): number[] {
  let trimmed = bytes;
  while (trimmed.length > 1 && trimmed[0] === 0) {
    trimmed = trimmed.slice(1);
  }
  const body = (trimmed[0] as number) >= 0x80 ? [0, ...trimmed] : [...trimmed];
  return [0x02, body.length, ...body];
}

export function derEncodeSignature(raw: Uint8Array): Uint8Array {
  const body = [...derInteger(raw.slice(0, 32)), ...derInteger(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

export async function assertion(
  auth: Authenticator,
  challenge: string,
  signCount = 2,
  flags = 0x05,
): Promise<{
  authenticatorData: string;
  clientDataJSON: string;
  id: string;
  signature: string;
}> {
  const rpIdHash = await sha256(new TextEncoder().encode("app.example")),
    authData = new Uint8Array([
      ...rpIdHash,
      flags,
      (signCount >> 24) & 0xff,
      (signCount >> 16) & 0xff,
      (signCount >> 8) & 0xff,
      signCount & 0xff,
    ]),
    data = clientData("webauthn.get", challenge),
    signed = new Uint8Array([...authData, ...(await sha256(data))]),
    signature = new Uint8Array(
      await crypto.subtle.sign(
        { hash: "SHA-256", name: "ECDSA" },
        auth.privateKey,
        new Uint8Array(signed),
      ),
    );
  return {
    authenticatorData: base64UrlEncode(authData),
    clientDataJSON: base64UrlEncode(data),
    id: base64UrlEncode(auth.credentialId),
    signature: base64UrlEncode(derEncodeSignature(signature)),
  };
}
