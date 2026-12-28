import {
  defineSecret,
  resolvePreviousSecrets,
  resolveSecret,
  type SecretSpec,
} from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";

export type StoreEncryptionDeclaration =
  | { key: string; previousKeys?: readonly string[] }
  | { env?: unknown; secret: SecretSpec };

export interface StoreValueCodec {
  readonly encrypted: boolean;
  decode(value: string, context: string): Promise<string | undefined>;
  encode(value: string, context: string): Promise<string>;
}

const PREFIX = "kamski-enc-v1";

export function storeEncryption(secret: SecretSpec, env?: unknown): StoreEncryptionDeclaration {
  return { env, secret };
}

function keyBytes(key: string): number {
  return new TextEncoder().encode(key).length;
}

function assertKeyMaterial(
  key: unknown,
  previousKeys: readonly unknown[],
): { key: string; previousKeys: string[] } {
  if (typeof key !== "string" || keyBytes(key) < 32) {
    throw new Error("store encryption key must be at least 32 bytes");
  }
  if (previousKeys.length > 4) {
    throw new Error("store encryption previousKeys must hold at most 4 keys");
  }
  const previous: string[] = [];
  for (const candidate of previousKeys) {
    if (typeof candidate !== "string" || keyBytes(candidate) < 32) {
      throw new Error("store encryption previous key must be at least 32 bytes");
    }
    if (candidate === key || previous.includes(candidate)) {
      throw new Error("store encryption previous key must not repeat another key");
    }
    previous.push(candidate);
  }
  return { key, previousKeys: previous };
}

function assertSecretSpec(secret: unknown): asserts secret is SecretSpec {
  if (!isRecord(secret) || typeof secret.name !== "string" || secret.name.length === 0) {
    throw new TypeError("secret name must be a non-empty string");
  }
  defineSecret(secret as unknown as SecretSpec);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlDecode(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]+$/u.test(text) || text.length % 4 === 1) {
    return undefined;
  }
  const padded =
    text.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (text.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

export function createStoreValueCodec(
  declaration: StoreEncryptionDeclaration | undefined,
  kind: string,
): StoreValueCodec {
  if (declaration === undefined) {
    return {
      encrypted: false,
      decode: async (value) => (value.startsWith(`${PREFIX}.`) ? undefined : value),
      encode: async (value) => value,
    };
  }
  if (!isRecord(declaration)) {
    throw new TypeError("store encryption declaration must be an object");
  }
  const resolveKeys: () => { key: string; previousKeys: string[] } =
    "secret" in declaration
      ? (): { key: string; previousKeys: string[] } => {
          assertSecretSpec(declaration.secret);
          return assertKeyMaterial(
            resolveSecret(declaration.secret, declaration.env),
            resolvePreviousSecrets(declaration.secret, declaration.env),
          );
        }
      : ((): (() => { key: string; previousKeys: string[] }) => {
          const previousKeys = declaration.previousKeys ?? [];
          if (!Array.isArray(previousKeys)) {
            throw new TypeError("store encryption previousKeys must be an array of strings");
          }
          const material = assertKeyMaterial(declaration.key, previousKeys);
          return (): { key: string; previousKeys: string[] } => material;
        })();
  if ("secret" in declaration) {
    assertSecretSpec(declaration.secret);
  }
  const imported = new Map<string, Promise<CryptoKey>>();
  const importKey = async (key: string): Promise<CryptoKey> => {
    let pending = imported.get(key);
    if (pending === undefined) {
      pending = (async (): Promise<CryptoKey> => {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(`kamski.store-encryption.v1\0${kind}\0${key}`),
        );
        return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["decrypt", "encrypt"]);
      })();
      imported.set(key, pending);
    }
    return pending;
  };
  return {
    encrypted: true,
    decode: async (value, context): Promise<string | undefined> => {
      const [prefix, ivText = "", ciphertextText = ""] = value.split(".");
      if (prefix !== PREFIX || value.split(".").length !== 3) {
        return undefined;
      }
      const iv = base64UrlDecode(ivText),
        ciphertext = base64UrlDecode(ciphertextText);
      if (iv?.length !== 12 || ciphertext === undefined) {
        return undefined;
      }
      const { key, previousKeys } = resolveKeys();
      for (const candidate of [key, ...previousKeys]) {
        try {
          const plaintext = await crypto.subtle.decrypt(
            {
              additionalData: new TextEncoder().encode(context),
              iv,
              name: "AES-GCM",
            },
            await importKey(candidate),
            ciphertext,
          );
          return new TextDecoder().decode(plaintext);
        } catch {
          await Promise.resolve();
        }
      }
      return undefined;
    },
    encode: async (value, context): Promise<string> => {
      const { key } = resolveKeys(),
        iv = crypto.getRandomValues(new Uint8Array(12)),
        ciphertext = await crypto.subtle.encrypt(
          {
            additionalData: new TextEncoder().encode(context),
            iv,
            name: "AES-GCM",
          },
          await importKey(key),
          new TextEncoder().encode(value),
        );
      return `${PREFIX}.${base64UrlEncode(iv)}.${base64UrlEncode(new Uint8Array(ciphertext))}`;
    },
  };
}
