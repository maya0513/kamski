import { lookupEnv } from "@kamski-js/backend";

export interface PasswordCredential {
  passwordEnv: string;
  passwordHash: string;
}

const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

export const DUMMY_PASSWORD_HASH =
  "pbkdf2-sha256$100000$07l3dSAZILX75Gq5wj0jyg$kdTqfP0kh2RjvQ9tmIaTvTyhm7YkIBD_bpU_41ahTcs";

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function derive(password: string, salt: Uint8Array, iterations: number, bytes: number) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { hash: "SHA-256", iterations, name: "PBKDF2", salt: salt as BufferSource },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, ITERATIONS, HASH_BYTES);
  return `pbkdf2-sha256$${ITERATIONS}$${encodeBase64Url(salt)}$${encodeBase64Url(hash)}`;
}

export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1) {
    return false;
  }
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = decodeBase64Url(parts[2] as string);
    expected = decodeBase64Url(parts[3] as string);
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) {
    return false;
  }
  const actual = await derive(password, salt, iterations, expected.length);
  return constantTimeEqual(actual, expected);
}

export async function verifyCredentialPassword(
  credential: PasswordCredential | undefined,
  password: string,
  env: unknown,
): Promise<boolean> {
  if (credential === undefined) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return false;
  }
  const { production, value: override } = lookupEnv(credential.passwordEnv, env);
  if (override === undefined && production) {
    throw new Error(`${credential.passwordEnv} must be set in production`);
  }
  if (override !== undefined) {
    return verifyPassword(password, await hashPassword(override));
  }
  return verifyPassword(password, credential.passwordHash);
}
