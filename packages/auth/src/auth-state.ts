const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  let encoded = btoa(binary).replaceAll("+", "-").replaceAll("/", "_");
  while (encoded.endsWith("=")) {
    encoded = encoded.slice(0, -1);
  }
  return encoded;
}

export function base64UrlDecode(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/u.test(text)) {
    return null;
  }
  const padded = text
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(text.length / 4) * 4, "=");
  try {
    const binary = atob(padded),
      bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.codePointAt(index) as number;
    }
    return bytes;
  } catch {
    return null;
  }
}

export function randomToken(bytes = 32): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Base64Url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(encoder.encode(text)));
  return base64UrlEncode(new Uint8Array(digest));
}

export function assertAuthStateTtl(label: string, value: number): void {
  if (typeof value !== "number") {
    throw new TypeError(`${label} must be an integer from 60 to 3600`);
  }
  if (!Number.isInteger(value) || value < 60 || value > 3600) {
    throw new Error(`${label} must be an integer from 60 to 3600`);
  }
}
