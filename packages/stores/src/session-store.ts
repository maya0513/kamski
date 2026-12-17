import { assertPositiveInteger } from "@kamski-js/core/internal";
import { createExpiryTracker } from "./expiry-tracker.ts";
import { createStoreValueCodec, type StoreEncryption } from "./store-encryption.ts";

export interface SessionStoreSetOptions {
  ttlSeconds?: number | undefined;
}

export function sessionExpiresAt(
  now: number,
  options: SessionStoreSetOptions | undefined,
): number | undefined {
  return options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000;
}

export interface SessionStoreEntry<T> {
  data: T;
  expiresAt: number | undefined;
}

export interface SessionEntryState<T> {
  data: T;
  expiresAt: number | undefined;
}

export function liveSessionEntry<T>(
  entry: SessionEntryState<T> | undefined,
  now: number,
): SessionEntryState<T> | undefined {
  return entry === undefined || (entry.expiresAt !== undefined && entry.expiresAt <= now)
    ? undefined
    : entry;
}

export function sessionEntryAfterSet<T>(
  data: T,
  now: number,
  options: SessionStoreSetOptions | undefined,
): SessionEntryState<T> {
  return { data, expiresAt: sessionExpiresAt(now, options) };
}

export function sessionEntryAfterUpdate<T>(
  entry: SessionEntryState<T> | undefined,
  update: { data: T; now: number; options: SessionStoreSetOptions | undefined },
): { entry: SessionEntryState<T> | undefined; updated: boolean } {
  return liveSessionEntry(entry, update.now) === undefined
    ? { entry: undefined, updated: false }
    : { entry: sessionEntryAfterSet(update.data, update.now, update.options), updated: true };
}

export interface SessionStore<T> {
  get(id: string): Promise<SessionStoreEntry<T> | undefined>;
  set(id: string, data: T, options?: SessionStoreSetOptions): Promise<void>;
  delete(id: string): Promise<void>;
  updateIfPresent?:
    | ((id: string, data: T, options?: SessionStoreSetOptions) => Promise<boolean>)
    | undefined;
}

const NOT_PLAIN: unique symbol = Symbol("kamski.notPlain");

function clonePlain(value: unknown, seen: WeakMap<object, object>): unknown {
  if (value === null || typeof value !== "object") {
    return typeof value === "function" || typeof value === "symbol" ? NOT_PLAIN : value;
  }
  const hit = seen.get(value);
  if (hit !== undefined) {
    return hit;
  }
  const prototype: unknown = Object.getPrototypeOf(value),
    isArray = Array.isArray(value);
  if (
    isArray ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null
  ) {
    return NOT_PLAIN;
  }
  const copy: Record<string, unknown> = isArray ? ([] as unknown as Record<string, unknown>) : {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) {
    const cloned = clonePlain((value as Record<string, unknown>)[key], seen);
    if (cloned === NOT_PLAIN) {
      return NOT_PLAIN;
    }
    if (key === "__proto__") {
      Object.defineProperty(copy, key, {
        configurable: true,
        enumerable: true,
        value: cloned,
        writable: true,
      });
    } else {
      copy[key] = cloned;
    }
  }
  if (isArray) {
    (copy as unknown as unknown[]).length = value.length;
  }
  return copy;
}

function cloneData<T>(data: T): T {
  try {
    const cloned = clonePlain(data, new WeakMap());
    if (cloned !== NOT_PLAIN) {
      return cloned as T;
    }
  } catch {
    return data;
  }
  try {
    return structuredClone(data);
  } catch {
    return data;
  }
}

export function createMemorySessionStore<T>(storeOptions?: {
  maxEntries?: number;
  encryption?: StoreEncryption | undefined;
}): SessionStore<T> {
  const codec = createStoreValueCodec(storeOptions?.encryption, "session");
  const maxEntries = storeOptions?.maxEntries ?? 100_000;
  assertPositiveInteger("memory session store maxEntries", maxEntries);
  const sessions = new Map<string, { data: T | string; expiresAt: number | undefined }>();
  const tracker = createExpiryTracker();
  return {
    delete: async (id: string): Promise<void> => {
      sessions.delete(id);
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      const stored = sessions.get(id),
        entry = liveSessionEntry(stored, Date.now());
      if (entry === undefined) {
        if (stored !== undefined) {
          sessions.delete(id);
        }
        return undefined;
      }
      if (codec.encrypted) {
        const decoded = await codec.decode(entry.data as string, id);
        if (decoded === undefined) {
          sessions.delete(id);
          return undefined;
        }
        return { data: JSON.parse(decoded) as T, expiresAt: entry.expiresAt };
      }
      return { data: cloneData(entry.data as T), expiresAt: entry.expiresAt };
    },
    set: async (id: string, data: T, options?: SessionStoreSetOptions): Promise<void> => {
      const now = Date.now();
      if (tracker.isDue(now)) {
        tracker.reset(null);
        for (const [key, entry] of sessions) {
          if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
            sessions.delete(key);
          } else {
            tracker.observe(entry.expiresAt);
          }
        }
      }
      if (!sessions.has(id) && sessions.size >= maxEntries) {
        const oldest = String(sessions.keys().next().value);
        sessions.delete(oldest);
      }
      const entry = sessionEntryAfterSet(
        codec.encrypted ? await codec.encode(JSON.stringify(data), id) : cloneData(data),
        now,
        options,
      );
      sessions.set(id, entry);
      tracker.observe(entry.expiresAt);
    },
    updateIfPresent: async (
      id: string,
      data: T,
      options?: SessionStoreSetOptions,
    ): Promise<boolean> => {
      const now = Date.now(),
        stored = sessions.get(id);
      if (liveSessionEntry(stored, now) === undefined) {
        if (stored !== undefined) {
          sessions.delete(id);
        }
        return false;
      }
      const transition = sessionEntryAfterUpdate(stored, {
        data: codec.encrypted ? await codec.encode(JSON.stringify(data), id) : cloneData(data),
        now,
        options,
      });
      sessions.set(id, transition.entry as SessionEntryState<T | string>);
      tracker.observe(transition.entry?.expiresAt);
      return transition.updated;
    },
  };
}

export function sessionEntryExpired(entry: { expiresAt?: number | undefined }): boolean {
  return (
    liveSessionEntry({ data: undefined, expiresAt: entry.expiresAt }, Date.now()) === undefined &&
    entry.expiresAt !== undefined
  );
}

export function decodeSessionRow<T>(
  data: unknown,
  expiresAt: unknown,
): SessionStoreEntry<T> | undefined {
  if (typeof expiresAt === "number" && expiresAt <= Date.now()) {
    return undefined;
  }
  if (typeof data !== "string") {
    return undefined;
  }
  try {
    return {
      data: JSON.parse(data) as T,
      expiresAt: typeof expiresAt === "number" ? expiresAt : undefined,
    };
  } catch {
    return undefined;
  }
}

export const SESSION_EARLIEST_SQL =
  "SELECT expires_at AS earliest FROM sessions WHERE expires_at IS NOT NULL ORDER BY expires_at LIMIT 1";

export const SESSION_MIGRATIONS: readonly (readonly string[])[] = [
  [
    "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER)",
  ],
  ["CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions (expires_at)"],
];

export const SESSION_SELECT_SQL = "SELECT data, expires_at FROM sessions WHERE id = ?";
export const SESSION_UPSERT_SQL =
  "INSERT INTO sessions (id, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at";
export const SESSION_DELETE_SQL = "DELETE FROM sessions WHERE id = ?";
export const SESSION_DELETE_EXPIRED_SQL =
  "DELETE FROM sessions WHERE id = ? AND expires_at IS NOT NULL AND expires_at <= ?";
export const SESSION_SWEEP_SQL =
  "DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at <= ?";
