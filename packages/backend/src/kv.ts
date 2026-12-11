import type { SessionStore, SessionStoreEntry, SessionStoreSetOptions } from "./session-store.ts";

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface KvSessionStoreOptions {
  prefix?: string;
}

const MIN_EXPIRATION_TTL_SECONDS = 60;

interface Envelope<T> {
  data: T;
  expiresAt?: number;
}

export function createKvSessionStore<T>(
  kv: KvNamespaceLike,
  options?: KvSessionStoreOptions,
): SessionStore<T> {
  const prefix = options?.prefix ?? "session:";
  const keyFor = (id: string): string => `${prefix}${id}`;
  return {
    delete: async (id: string): Promise<void> => {
      await kv.delete(keyFor(id));
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      const raw = await kv.get(keyFor(id));
      if (raw === null) {
        return undefined;
      }
      const envelope = parseEnvelope<T>(raw);
      if (
        envelope === undefined ||
        (envelope.expiresAt !== undefined && envelope.expiresAt <= Date.now())
      ) {
        await kv.delete(keyFor(id));
        return undefined;
      }
      return { data: envelope.data, expiresAt: envelope.expiresAt };
    },
    set: async (id: string, data: T, setOptions?: SessionStoreSetOptions): Promise<void> => {
      const ttlSeconds = setOptions?.ttlSeconds;
      if (ttlSeconds !== undefined && ttlSeconds <= 0) {
        await kv.delete(keyFor(id));
        return;
      }
      const envelope: Envelope<T> =
        ttlSeconds === undefined ? { data } : { data, expiresAt: Date.now() + ttlSeconds * 1000 };
      await kv.put(
        keyFor(id),
        JSON.stringify(envelope),
        ttlSeconds === undefined
          ? undefined
          : { expirationTtl: Math.max(MIN_EXPIRATION_TTL_SECONDS, Math.ceil(ttlSeconds)) },
      );
    },
  };
}

function parseEnvelope<T>(raw: string): Envelope<T> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || !("data" in parsed)) {
      return undefined;
    }
    const envelope = parsed as Envelope<T>;
    if (envelope.expiresAt !== undefined && typeof envelope.expiresAt !== "number") {
      return undefined;
    }
    return envelope;
  } catch {
    return undefined;
  }
}
