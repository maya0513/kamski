import { assertKnownKeys, isRecord } from "@kamski-js/core/internal";
import { base64UrlDecode, base64UrlEncode } from "./auth-state.ts";

const encoder = new TextEncoder();
const MAX_ITERATIONS = 10_000_000;
const MAX_SALT_BYTES = 128;
const MAX_HASH_BYTES = 128;

export type PasswordHashAlgorithm = "pbkdf2-sha256";

export interface PasswordHasherOptions {
  algorithm?: PasswordHashAlgorithm;
  hashBytes?: number;
  iterations?: number;
  saltBytes?: number;
}

export interface PasswordHasher {
  readonly algorithm: PasswordHashAlgorithm;
  readonly hashBytes: number;
  readonly iterations: number;
  readonly saltBytes: number;
  hash(password: string): Promise<string>;
  verify(password: string, encoded: string): Promise<boolean>;
  verifyDummy(password: string): Promise<false>;
}

function assertDeclaredInteger(label: string, value: number, min: number, max: number): void {
  if (typeof value !== "number") {
    throw new TypeError(`${label} must be an integer from ${min} to ${max}`);
  }
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer from ${min} to ${max}`);
  }
}

function assertPassword(password: string): void {
  if (typeof password !== "string") {
    throw new TypeError("password must be a string");
  }
}

async function derive(
  password: string,
  salt: Uint8Array,
  iterations: number,
  bytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { hash: "SHA-256", iterations, name: "PBKDF2", salt: salt as BufferSource },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  let difference = 0;
  for (let index = 0; index < right.length; index += 1) {
    difference |= (left[index] as number) ^ (right[index] as number);
  }
  return difference === 0;
}

export function definePasswordHasher(options: PasswordHasherOptions = {}): PasswordHasher {
  const declared: unknown = options;
  if (!isRecord(declared)) {
    throw new TypeError("definePasswordHasher options must be an object");
  }
  assertKnownKeys({
    allowed: ["algorithm", "hashBytes", "iterations", "saltBytes"],
    noun: "option",
    value: declared,
    where: "definePasswordHasher",
  });
  const algorithm: unknown = options.algorithm ?? "pbkdf2-sha256",
    hashBytes = options.hashBytes ?? 32,
    iterations = options.iterations ?? 100_000,
    saltBytes = options.saltBytes ?? 16;
  if (typeof algorithm !== "string") {
    throw new TypeError('password hasher algorithm must be "pbkdf2-sha256"');
  }
  if (algorithm !== "pbkdf2-sha256") {
    throw new Error('password hasher algorithm must be "pbkdf2-sha256"');
  }
  assertDeclaredInteger("password hasher iterations", iterations, 1, MAX_ITERATIONS);
  assertDeclaredInteger("password hasher saltBytes", saltBytes, 8, MAX_SALT_BYTES);
  assertDeclaredInteger("password hasher hashBytes", hashBytes, 16, MAX_HASH_BYTES);
  return Object.freeze({
    algorithm,
    hash: async (password: string): Promise<string> => {
      assertPassword(password);
      const salt = crypto.getRandomValues(new Uint8Array(saltBytes)),
        hash = await derive(password, salt, iterations, hashBytes);
      return `pbkdf2-sha256$${iterations}$${base64UrlEncode(salt)}$${base64UrlEncode(hash)}`;
    },
    hashBytes,
    iterations,
    saltBytes,
    verify: async (password: string, encoded: string): Promise<boolean> => {
      assertPassword(password);
      if (typeof encoded !== "string") {
        throw new TypeError("encoded password hash must be a string");
      }
      const parts = encoded.split("$");
      if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
        return false;
      }
      const storedIterations = /^[0-9]+$/u.test(parts[1] as string) ? Number(parts[1]) : 0;
      if (storedIterations < 1 || storedIterations > MAX_ITERATIONS) {
        return false;
      }
      const salt = base64UrlDecode(parts[2] as string),
        expected = base64UrlDecode(parts[3] as string);
      if (
        salt === null ||
        expected === null ||
        salt.length === 0 ||
        salt.length > MAX_SALT_BYTES ||
        expected.length === 0 ||
        expected.length > MAX_HASH_BYTES
      ) {
        return false;
      }
      const actual = await derive(password, salt, storedIterations, expected.length);
      return constantTimeEqual(actual, expected);
    },
    verifyDummy: async (password: string): Promise<false> => {
      assertPassword(password);
      await derive(password, new Uint8Array(saltBytes), iterations, hashBytes);
      return false;
    },
  });
}
