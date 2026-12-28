import { isStoreScope, type StoreScope } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import {
  decodeSessionRow,
  liveSessionEntry,
  sessionEntryAfterSet,
  type SessionEntry,
  type SessionSetOptions,
} from "./session-entry.ts";
import { createStoreValueCodec, type StoreEncryptionDeclaration } from "./store-encryption.ts";

export type { SessionEntry, SessionSetOptions } from "./session-entry.ts";

export interface SessionStore<T> {
  readonly scope: StoreScope;
  delete(id: string): Promise<void>;
  get(id: string): Promise<SessionEntry<T> | undefined>;
  set(id: string, data: T, options?: SessionSetOptions): Promise<void>;
  updateIfPresent?:
    | ((id: string, data: T, options?: SessionSetOptions) => Promise<boolean>)
    | undefined;
}

export interface MemorySessionStoreOptions {
  encryption?: StoreEncryptionDeclaration;
  maxEntries?: number;
}

export function assertStoreShape(
  value: unknown,
  message: string,
  operations: readonly string[],
): void {
  if (!isRecord(value)) {
    throw new TypeError(message);
  }
  for (const operation of operations) {
    const candidate = value[operation];
    if (candidate !== undefined && typeof candidate !== "function") {
      throw new TypeError(message);
    }
  }
  if (
    !isStoreScope(value.scope) ||
    operations.some((operation) => typeof value[operation] !== "function")
  ) {
    throw new Error(message);
  }
}

export function assertSessionStore<T>(value: unknown, where: string): SessionStore<T> {
  assertStoreShape(
    value,
    `${where} must be a session store with get, set, and delete, declaring scope "process", "host", or "shared"`,
    ["delete", "get", "set"],
  );
  return value as SessionStore<T>;
}

export function cloneStoreValue<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

interface MemorySessionRecord {
  data: unknown;
  expiresAt: number | undefined;
}

export function createMemorySessionStore<T>(
  options: MemorySessionStoreOptions = {},
): SessionStore<T> {
  const maxEntries = options.maxEntries ?? 10_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error("memory session store maxEntries must be a positive integer");
  }
  const codec = createStoreValueCodec(options.encryption, "session"),
    entries = new Map<string, MemorySessionRecord>();
  const sweepExpired = (now: number): void => {
    for (const [id, entry] of entries) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
        entries.delete(id);
      }
    }
  };
  const write = async (
    id: string,
    data: T,
    setOptions: SessionSetOptions | undefined,
  ): Promise<void> => {
    const now = Date.now(),
      entry = sessionEntryAfterSet(data, now, setOptions),
      stored = codec.encrypted
        ? await codec.encode(JSON.stringify(data), id)
        : cloneStoreValue(data);
    sweepExpired(now);
    entries.delete(id);
    entries.set(id, { data: stored, expiresAt: entry.expiresAt });
    while (entries.size > maxEntries) {
      entries.delete(entries.keys().next().value as string);
    }
  };
  return {
    delete: async (id): Promise<void> => {
      entries.delete(id);
    },
    get: async (id): Promise<SessionEntry<T> | undefined> => {
      const entry = entries.get(id);
      if (entry === undefined) {
        return undefined;
      }
      if (liveSessionEntry(entry, Date.now()) === undefined) {
        entries.delete(id);
        return undefined;
      }
      if (!codec.encrypted) {
        return { data: cloneStoreValue(entry.data) as T, expiresAt: entry.expiresAt };
      }
      const decoded = await codec.decode(entry.data as string, id),
        parsed = decoded === undefined ? undefined : decodeSessionRow<T>(decoded, entry.expiresAt);
      if (parsed === undefined) {
        entries.delete(id);
      }
      return parsed;
    },
    scope: "process",
    set: write,
    updateIfPresent: async (id, data, setOptions): Promise<boolean> => {
      const entry = entries.get(id);
      if (entry === undefined || liveSessionEntry(entry, Date.now()) === undefined) {
        entries.delete(id);
        return false;
      }
      await write(id, data, setOptions);
      return true;
    },
  };
}
