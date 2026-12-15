import type { KvNamespaceLike } from "@kamski-js/core";

export interface AuthStateStore<T> {
  put(id: string, value: T, ttlSeconds: number): Promise<void>;
  take(id: string): Promise<T | null>;
}

export function createMemoryAuthStateStore<T>(
  options: { maxEntries?: number } = {},
): AuthStateStore<T> {
  const maxEntries = options.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new TypeError("auth state store maxEntries must be a positive integer");
  }
  const entries = new Map<string, { expiresAt: number; value: T }>();
  return {
    put: (id, value, ttlSeconds): Promise<void> => {
      const now = Date.now();
      for (const [key, entry] of entries) {
        if (entry.expiresAt <= now) {
          entries.delete(key);
        }
      }
      entries.delete(id);
      while (entries.size >= maxEntries) {
        entries.delete(String(entries.keys().next().value));
      }
      entries.set(id, { expiresAt: now + ttlSeconds * 1000, value });
      return Promise.resolve();
    },
    take: (id): Promise<T | null> => {
      const entry = entries.get(id);
      entries.delete(id);
      if (entry === undefined || entry.expiresAt <= Date.now()) {
        return Promise.resolve(null);
      }
      return Promise.resolve(entry.value);
    },
  };
}

export function createKvAuthStateStore<T>(
  kv: KvNamespaceLike,
  options: { prefix?: string } = {},
): AuthStateStore<T> {
  const prefix = options.prefix ?? "auth-state:";
  return {
    put: async (id, value, ttlSeconds): Promise<void> => {
      await kv.put(`${prefix}${id}`, JSON.stringify(value), {
        expirationTtl: Math.max(60, ttlSeconds),
      });
    },
    take: async (id): Promise<T | null> => {
      const raw = await kv.get(`${prefix}${id}`);
      if (raw === null) {
        return null;
      }
      await kv.delete(`${prefix}${id}`);
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    },
  };
}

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
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new Uint8Array(new TextEncoder().encode(text)),
  );
  return base64UrlEncode(new Uint8Array(digest));
}
