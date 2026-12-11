export interface SessionStoreSetOptions {
  ttlSeconds?: number | undefined;
}

export interface SessionStoreEntry<T> {
  data: T;
  expiresAt: number | undefined;
}

export interface SessionStore<T> {
  get(id: string): Promise<SessionStoreEntry<T> | undefined>;
  set(id: string, data: T, options?: SessionStoreSetOptions): Promise<void>;
  delete(id: string): Promise<void>;
}

export function createMemorySessionStore<T>(): SessionStore<T> {
  const sessions = new Map<string, { data: T; expiresAt: number | undefined }>();
  let earliestExpiry = Number.POSITIVE_INFINITY;
  return {
    delete: async (id: string): Promise<void> => {
      sessions.delete(id);
    },
    get: async (id: string): Promise<SessionStoreEntry<T> | undefined> => {
      const entry = sessions.get(id);
      if (entry === undefined) {
        return undefined;
      }
      if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
        sessions.delete(id);
        return undefined;
      }
      return { data: entry.data, expiresAt: entry.expiresAt };
    },
    set: async (id: string, data: T, options?: SessionStoreSetOptions): Promise<void> => {
      const now = Date.now();
      if (earliestExpiry <= now) {
        earliestExpiry = Number.POSITIVE_INFINITY;
        for (const [key, entry] of sessions) {
          if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
            sessions.delete(key);
          } else if (entry.expiresAt !== undefined && entry.expiresAt < earliestExpiry) {
            earliestExpiry = entry.expiresAt;
          }
        }
      }
      const expiresAt =
        options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000;
      sessions.set(id, { data, expiresAt });
      if (expiresAt !== undefined && expiresAt < earliestExpiry) {
        earliestExpiry = expiresAt;
      }
    },
  };
}

export function sessionEntryExpired(entry: { expiresAt?: number | undefined }): boolean {
  return entry.expiresAt !== undefined && entry.expiresAt <= Date.now();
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
