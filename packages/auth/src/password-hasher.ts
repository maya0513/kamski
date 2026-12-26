import { assertKnownKeys, isRecord } from "@kamski-js/core/internal";
import { base64UrlDecode, base64UrlEncode } from "./auth-state.ts";

const encoder = new TextEncoder();
const MAX_ITERATIONS = 10_000_000;
const MAX_SALT_BYTES = 128;
const MAX_HASH_BYTES = 128;

export const WORKERS_PBKDF2_MAX_ITERATIONS = 100_000;

export type PasswordHashAlgorithm = "pbkdf2-sha256";

export type PasswordHasherTransport = "node" | "workers";

export interface PasswordHasherOptions {
  algorithm?: PasswordHashAlgorithm;
  hashBytes?: number;
  iterations?: number;
  saltBytes?: number;
  transport?: PasswordHasherTransport;
}

export interface PasswordHasher {
  readonly algorithm: PasswordHashAlgorithm;
  readonly hashBytes: number;
  readonly iterations: number;
  readonly saltBytes: number;
  readonly transport: PasswordHasherTransport | undefined;
  hash(password: string): Promise<string>;
  needsRehash(encoded: string): boolean;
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

function assertTransportDeclaration(
  transport: PasswordHasherTransport | undefined,
  iterations: number,
): void {
  if (iterations <= WORKERS_PBKDF2_MAX_ITERATIONS) {
    return;
  }
  if (transport === "workers") {
    throw new Error(
      `definePasswordHasher declares transport "workers" with iterations ${iterations}, but Cloudflare Workers caps PBKDF2 at ${WORKERS_PBKDF2_MAX_ITERATIONS} iterations: declare iterations at or below ${WORKERS_PBKDF2_MAX_ITERATIONS}, or declare transport "node" only when this app never runs on Workers`,
    );
  }
  if (transport === undefined) {
    throw new Error(
      `definePasswordHasher declares iterations ${iterations} above the Cloudflare Workers PBKDF2 cap of ${WORKERS_PBKDF2_MAX_ITERATIONS} without naming a transport: declare transport "workers" with iterations at or below ${WORKERS_PBKDF2_MAX_ITERATIONS}, or declare transport "node" when this app never runs on Workers`,
    );
  }
}

async function derive(
  subject: string,
  password: string,
  salt: Uint8Array,
  iterations: number,
  bytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle
    .deriveBits(
      { hash: "SHA-256", iterations, name: "PBKDF2", salt: salt as BufferSource },
      key,
      bytes * 8,
    )
    .catch((error: unknown) => {
      if (error instanceof Error && error.name === "NotSupportedError") {
        throw new Error(
          `${subject} uses PBKDF2 with ${iterations} iterations, which this runtime refused with NotSupportedError: Cloudflare Workers caps PBKDF2 at ${WORKERS_PBKDF2_MAX_ITERATIONS} iterations, so declare iterations at or below ${WORKERS_PBKDF2_MAX_ITERATIONS} with transport "workers", or rehash stored passwords at or below the cap before serving them from Workers`,
          { cause: error },
        );
      }
      throw error;
    });
  return new Uint8Array(bits);
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  let difference = 0;
  for (let index = 0; index < right.length; index += 1) {
    difference |= (left[index] as number) ^ (right[index] as number);
  }
  return difference === 0;
}

interface StoredPasswordHash {
  expected: Uint8Array;
  iterations: number;
  salt: Uint8Array;
}

function parseStoredPasswordHash(encoded: string): StoredPasswordHash | null {
  const parts = encoded.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
    return null;
  }
  const iterations = /^[0-9]+$/u.test(parts[1] as string) ? Number(parts[1]) : 0;
  if (iterations < 1 || iterations > MAX_ITERATIONS) {
    return null;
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
    return null;
  }
  return { expected, iterations, salt };
}

export function definePasswordHasher(options: PasswordHasherOptions = {}): PasswordHasher {
  const declared: unknown = options;
  if (!isRecord(declared)) {
    throw new TypeError("definePasswordHasher options must be an object");
  }
  assertKnownKeys({
    allowed: ["algorithm", "hashBytes", "iterations", "saltBytes", "transport"],
    noun: "option",
    value: declared,
    where: "definePasswordHasher",
  });
  const algorithm: unknown = options.algorithm ?? "pbkdf2-sha256",
    hashBytes = options.hashBytes ?? 32,
    iterations = options.iterations ?? WORKERS_PBKDF2_MAX_ITERATIONS,
    saltBytes = options.saltBytes ?? 16,
    transport: unknown = options.transport;
  if (typeof algorithm !== "string") {
    throw new TypeError('password hasher algorithm must be "pbkdf2-sha256"');
  }
  if (algorithm !== "pbkdf2-sha256") {
    throw new Error('password hasher algorithm must be "pbkdf2-sha256"');
  }
  if (transport !== undefined && typeof transport !== "string") {
    throw new TypeError('password hasher transport must be "node" or "workers"');
  }
  if (transport !== undefined && transport !== "node" && transport !== "workers") {
    throw new Error('password hasher transport must be "node" or "workers"');
  }
  assertDeclaredInteger("password hasher iterations", iterations, 1, MAX_ITERATIONS);
  assertDeclaredInteger("password hasher saltBytes", saltBytes, 8, MAX_SALT_BYTES);
  assertDeclaredInteger("password hasher hashBytes", hashBytes, 16, MAX_HASH_BYTES);
  assertTransportDeclaration(transport, iterations);
  return Object.freeze({
    algorithm,
    hash: async (password: string): Promise<string> => {
      assertPassword(password);
      const salt = crypto.getRandomValues(new Uint8Array(saltBytes)),
        hash = await derive("password hasher hash", password, salt, iterations, hashBytes);
      return `pbkdf2-sha256$${iterations}$${base64UrlEncode(salt)}$${base64UrlEncode(hash)}`;
    },
    hashBytes,
    iterations,
    needsRehash: (encoded: string): boolean => {
      if (typeof encoded !== "string") {
        throw new TypeError("encoded password hash must be a string");
      }
      const stored = parseStoredPasswordHash(encoded);
      if (stored === null) {
        return true;
      }
      return (
        stored.iterations < iterations ||
        stored.salt.length < saltBytes ||
        stored.expected.length < hashBytes ||
        (transport === "workers" && stored.iterations > WORKERS_PBKDF2_MAX_ITERATIONS)
      );
    },
    saltBytes,
    transport,
    verify: async (password: string, encoded: string): Promise<boolean> => {
      assertPassword(password);
      if (typeof encoded !== "string") {
        throw new TypeError("encoded password hash must be a string");
      }
      const stored = parseStoredPasswordHash(encoded);
      if (stored === null) {
        return false;
      }
      if (transport === "workers" && stored.iterations > WORKERS_PBKDF2_MAX_ITERATIONS) {
        throw new Error(
          `stored password hash uses PBKDF2 with ${stored.iterations} iterations, above the Cloudflare Workers cap of ${WORKERS_PBKDF2_MAX_ITERATIONS} declared for this password hasher: rehash the password at or below ${WORKERS_PBKDF2_MAX_ITERATIONS} iterations on Node, or reset the password, before serving this account from Workers`,
        );
      }
      const actual = await derive(
        "stored password hash",
        password,
        stored.salt,
        stored.iterations,
        stored.expected.length,
      );
      return constantTimeEqual(actual, stored.expected);
    },
    verifyDummy: async (password: string): Promise<false> => {
      assertPassword(password);
      await derive(
        "password hasher dummy verification",
        password,
        new Uint8Array(saltBytes),
        iterations,
        hashBytes,
      );
      return false;
    },
  });
}
