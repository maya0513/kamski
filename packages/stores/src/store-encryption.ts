import {
  defineSecret,
  resolvePreviousSecrets,
  resolveSecret,
  type SecretSpec,
} from "@kamski-js/core";

export type StoreEncryption =
  | { key: string; previousKeys?: readonly string[] | undefined }
  | { secret: SecretSpec; env?: unknown };

export function storeEncryption(secret: SecretSpec, env?: unknown): StoreEncryption {
  return { secret: defineSecret(secret), env };
}

export interface StoreValueCodec {
  readonly encrypted: boolean;
  encode(plaintext: string, context: string): Promise<string>;
  decode(stored: string, context: string): Promise<string | undefined>;
}

const PREFIX = "kamski-enc-v1.";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function assertKey(name: string, key: unknown): asserts key is string {
  if (typeof key !== "string") {
    throw new TypeError(`store encryption ${name} must be a string`);
  }
  if (encoder.encode(key).length < 32) {
    throw new Error(`store encryption ${name} must be at least 32 bytes`);
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/[=]+$/u, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]+$/u.test(text)) {
    return undefined;
  }
  try {
    const binary = atob(
      text
        .replaceAll("-", "+")
        .replaceAll("_", "/")
        .padEnd(Math.ceil(text.length / 4) * 4, "="),
    );
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return undefined;
  }
}

async function importKey(purpose: string, material: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`kamski.store-encryption.v1\0${purpose}\0${material}`),
  );
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export function createStoreValueCodec(
  encryption: StoreEncryption | undefined,
  purpose: "session" | "page-cache",
): StoreValueCodec {
  if (encryption === undefined) {
    return {
      encrypted: false,
      decode: async (stored: string): Promise<string | undefined> =>
        stored.startsWith(PREFIX) ? undefined : stored,
      encode: async (plaintext: string): Promise<string> => plaintext,
    };
  }
  const candidate: unknown = encryption;
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    throw new TypeError("store encryption must be an object with a key");
  }
  const normalized =
    "secret" in encryption
      ? { kind: "secret" as const, secret: encryption.secret, env: encryption.env }
      : { kind: "key" as const, key: encryption.key, previousKeys: encryption.previousKeys };
  if (normalized.kind === "secret") {
    defineSecret(normalized.secret);
  } else {
    assertKey("key", normalized.key);
    const previous = normalized.previousKeys ?? [];
    if (!Array.isArray(previous)) {
      throw new TypeError("store encryption previousKeys must be an array of strings");
    }
    if (previous.length > 4) {
      throw new Error("store encryption previousKeys holds at most four keys");
    }
    for (const key of previous) {
      assertKey("previous key", key);
    }
    if (new Set([normalized.key, ...previous]).size !== previous.length + 1) {
      throw new Error("store encryption keys must not repeat");
    }
  }
  const materials = (): string[] => {
    if (normalized.kind === "key") {
      return [normalized.key, ...(normalized.previousKeys ?? [])];
    }
    const resolved = [
      resolveSecret(normalized.secret, normalized.env),
      ...resolvePreviousSecrets(normalized.secret, normalized.env),
    ];
    if (new Set(resolved).size !== resolved.length) {
      throw new Error("store encryption keys must not repeat");
    }
    return resolved;
  };
  let keysPromise: Promise<CryptoKey[]> | null = null;
  const keys = async (): Promise<CryptoKey[]> => {
    keysPromise ??= Promise.all(materials().map(async (material) => importKey(purpose, material)));
    return keysPromise;
  };
  return {
    encrypted: true,
    decode: async (stored: string, context: string): Promise<string | undefined> => {
      if (!stored.startsWith(PREFIX)) {
        return undefined;
      }
      const parts = stored.slice(PREFIX.length).split(".");
      if (parts.length !== 2) {
        return undefined;
      }
      const iv = fromBase64Url(parts[0]!);
      const ciphertext = fromBase64Url(parts[1]!);
      if (iv?.length !== 12 || ciphertext === undefined) {
        return undefined;
      }
      const candidates = await keys();
      const attempt = async (index: number): Promise<string | undefined> => {
        const key = candidates[index];
        if (key === undefined) {
          return undefined;
        }
        try {
          const plaintext = await crypto.subtle.decrypt(
            { additionalData: encoder.encode(context), iv, name: "AES-GCM" },
            key,
            ciphertext,
          );
          return decoder.decode(plaintext);
        } catch {
          return attempt(index + 1);
        }
      };
      return attempt(0);
    },
    encode: async (plaintext: string, context: string): Promise<string> => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const [key] = await keys();
      const ciphertext = await crypto.subtle.encrypt(
        { additionalData: encoder.encode(context), iv, name: "AES-GCM" },
        key!,
        encoder.encode(plaintext),
      );
      return `${PREFIX}${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
    },
  };
}
