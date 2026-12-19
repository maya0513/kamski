export interface SoftwareAuthenticator {
  credentialId: Uint8Array;
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/"),
    binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "=")),
    bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.codePointAt(index) as number;
  }
  return bytes;
}

function cborHead(major: number, value: number): number[] {
  if (value < 24) {
    return [(major << 5) | value];
  }
  if (value < 256) {
    return [(major << 5) | 24, value];
  }
  return [(major << 5) | 25, value >> 8, value & 0xff];
}

function cborEncode(value: unknown): Uint8Array {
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

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

export async function makeAuthenticator(): Promise<SoftwareAuthenticator> {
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

function clientData(type: string, challenge: string, origin: string): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ challenge, origin, type }));
}

export async function registrationResponse(
  authenticator: SoftwareAuthenticator,
  challenge: string,
  rpId = "localhost",
  origin = "http://localhost",
): Promise<{ attestationObject: string; clientDataJSON: string; id: string }> {
  const x = base64UrlDecode(authenticator.publicJwk.x as string),
    y = base64UrlDecode(authenticator.publicJwk.y as string),
    cose = cborEncode(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, x],
        [-3, y],
      ]),
    ),
    rpIdHash = await sha256(new TextEncoder().encode(rpId)),
    authData = new Uint8Array([
      ...rpIdHash,
      0x45,
      0,
      0,
      0,
      1,
      ...new Uint8Array(16),
      authenticator.credentialId.length >> 8,
      authenticator.credentialId.length & 0xff,
      ...authenticator.credentialId,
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
    clientDataJSON: base64UrlEncode(clientData("webauthn.create", challenge, origin)),
    id: base64UrlEncode(authenticator.credentialId),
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

export async function assertionResponse(
  authenticator: SoftwareAuthenticator,
  challenge: string,
  signCount = 2,
  rpId = "localhost",
  origin = "http://localhost",
): Promise<{
  authenticatorData: string;
  clientDataJSON: string;
  id: string;
  signature: string;
  userHandle: null;
}> {
  const rpIdHash = await sha256(new TextEncoder().encode(rpId)),
    authData = new Uint8Array([
      ...rpIdHash,
      0x05,
      (signCount >> 24) & 0xff,
      (signCount >> 16) & 0xff,
      (signCount >> 8) & 0xff,
      signCount & 0xff,
    ]),
    data = clientData("webauthn.get", challenge, origin),
    signed = new Uint8Array([...authData, ...(await sha256(data))]),
    signature = new Uint8Array(
      await crypto.subtle.sign(
        { hash: "SHA-256", name: "ECDSA" },
        authenticator.privateKey,
        signed as BufferSource,
      ),
    );
  return {
    authenticatorData: base64UrlEncode(authData),
    clientDataJSON: base64UrlEncode(data),
    id: base64UrlEncode(authenticator.credentialId),
    signature: base64UrlEncode(derEncodeSignature(signature)),
    userHandle: null,
  };
}
