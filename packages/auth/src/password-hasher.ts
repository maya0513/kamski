import { base64UrlDecode, base64UrlEncode, isRecord } from "./auth-state.ts";

export const WORKERS_PBKDF2_MAX_ITERATIONS = 100_000;

export interface PasswordHasherOptions {
  algorithm?: "pbkdf2-sha256" | undefined;
  hashBytes?: number | undefined;
  iterations?: number | undefined;
  saltBytes?: number | undefined;
  transport?: "node" | "workers" | undefined;
}

export interface PasswordHasher {
  readonly algorithm: "pbkdf2-sha256";
  readonly hashBytes: number;
  readonly iterations: number;
  readonly saltBytes: number;
  readonly transport: "node" | "workers" | undefined;
  hash(password: string): Promise<string>;
  needsRehash(encoded: string): boolean;
  verify(password: string, encoded: string): Promise<boolean>;
  verifyDummy(password: string): Promise<false>;
}

interface StoredHash {
  hash: Uint8Array;
  iterations: number;
  salt: Uint8Array;
}

const KNOWN_OPTIONS = new Set(["algorithm", "hashBytes", "iterations", "saltBytes", "transport"]);

function assertIntegerOption(
  name: string,
  value: unknown,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== "number") {
    throw new TypeError(`${name} must be an integer from ${minimum} to ${maximum}`);
  }
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

function parseStoredHash(encoded: string): StoredHash | null {
  const parts = encoded.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256" || !/^[0-9]+$/u.test(parts[1] as string)) {
    return null;
  }
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10_000_000) {
    return null;
  }
  const salt = base64UrlDecode(parts[2] as string),
    hash = base64UrlDecode(parts[3] as string);
  if (
    salt === null ||
    hash === null ||
    salt.length === 0 ||
    salt.length > 128 ||
    hash.length === 0 ||
    hash.length > 128
  ) {
    return null;
  }
  return { hash, iterations, salt };
}

function assertPassword(password: string): void {
  if (typeof password !== "string") {
    throw new TypeError("password must be a string");
  }
}

function assertEncoded(encoded: string): void {
  if (typeof encoded !== "string") {
    throw new TypeError("encoded password hash must be a string");
  }
}

export function definePasswordHasher(options: PasswordHasherOptions = {}): PasswordHasher {
  if (!isRecord(options)) {
    throw new TypeError("definePasswordHasher options must be an object");
  }
  for (const key of Object.keys(options)) {
    if (!KNOWN_OPTIONS.has(key)) {
      throw new Error(`definePasswordHasher has an unknown option "${key}"`);
    }
  }
  const algorithm = options.algorithm ?? "pbkdf2-sha256";
  if (algorithm !== "pbkdf2-sha256") {
    const message = 'algorithm must be "pbkdf2-sha256"';
    if (typeof algorithm !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  const { transport } = options;
  if (transport !== undefined && transport !== "node" && transport !== "workers") {
    const message = 'transport must be "node" or "workers"';
    if (typeof transport !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  const iterations = assertIntegerOption(
      "iterations",
      options.iterations ?? 100_000,
      1,
      10_000_000,
    ),
    saltBytes = assertIntegerOption("saltBytes", options.saltBytes ?? 16, 8, 128),
    hashBytes = assertIntegerOption("hashBytes", options.hashBytes ?? 32, 16, 128);
  if (iterations > WORKERS_PBKDF2_MAX_ITERATIONS && transport === "workers") {
    throw new Error(
      `definePasswordHasher declares transport "workers" with iterations ${iterations}, but Cloudflare Workers caps PBKDF2 at ${WORKERS_PBKDF2_MAX_ITERATIONS}: declare transport "node" only when this app never runs on Workers`,
    );
  }
  if (iterations > WORKERS_PBKDF2_MAX_ITERATIONS && transport === undefined) {
    throw new Error(
      `definePasswordHasher declares iterations ${iterations} above the Cloudflare Workers PBKDF2 cap of ${WORKERS_PBKDF2_MAX_ITERATIONS} without naming a transport: declare transport "node" when this app never runs on Workers, or transport "workers" at or below the cap`,
    );
  }

  const derive = async (
    subject: string,
    password: string,
    salt: Uint8Array,
    rounds: number,
    bytes: number,
  ): Promise<Uint8Array> => {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    try {
      return new Uint8Array(
        await crypto.subtle.deriveBits(
          { hash: "SHA-256", iterations: rounds, name: "PBKDF2", salt: salt as BufferSource },
          key,
          bytes * 8,
        ),
      );
    } catch (error) {
      if (error instanceof Error && error.name === "NotSupportedError") {
        throw new Error(
          `${subject} uses PBKDF2 with ${rounds} iterations, which this runtime refused with NotSupportedError: Cloudflare Workers caps PBKDF2 at ${WORKERS_PBKDF2_MAX_ITERATIONS} iterations, so declare transport "workers" at or below the cap or run this hasher on Node`,
          { cause: error },
        );
      }
      throw error;
    }
  };

  const hasher: PasswordHasher = {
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
      assertEncoded(encoded);
      const stored = parseStoredHash(encoded);
      if (stored === null) {
        return true;
      }
      return (
        stored.iterations < iterations ||
        stored.salt.length < saltBytes ||
        stored.hash.length < hashBytes ||
        (transport === "workers" && stored.iterations > WORKERS_PBKDF2_MAX_ITERATIONS)
      );
    },
    saltBytes,
    transport,
    verify: async (password: string, encoded: string): Promise<boolean> => {
      assertPassword(password);
      assertEncoded(encoded);
      const stored = parseStoredHash(encoded);
      if (stored === null) {
        await derive(
          "password hasher dummy verification",
          password,
          new Uint8Array(saltBytes),
          iterations,
          hashBytes,
        );
        return false;
      }
      if (transport === "workers" && stored.iterations > WORKERS_PBKDF2_MAX_ITERATIONS) {
        throw new Error(
          `stored password hash uses PBKDF2 with ${stored.iterations} iterations, above the Cloudflare Workers cap of ${WORKERS_PBKDF2_MAX_ITERATIONS}: rehash the password at or below ${WORKERS_PBKDF2_MAX_ITERATIONS} iterations on Node, or reset the password`,
        );
      }
      const derived = await derive(
        "stored password hash",
        password,
        stored.salt,
        stored.iterations,
        stored.hash.length,
      );
      let difference = 0;
      for (let index = 0; index < derived.length; index += 1) {
        difference |= (derived[index] as number) ^ (stored.hash[index] as number);
      }
      return difference === 0;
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
  };
  return Object.freeze(hasher);
}
