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
      for (const [key, entry] of sessions) {
        if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
          sessions.delete(key);
        }
      }
      sessions.set(id, {
        data,
        expiresAt: options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000,
      });
    },
  };
}

export function sessionEntryExpired<T>(entry: SessionStoreEntry<T>): boolean {
  return entry.expiresAt !== undefined && entry.expiresAt <= Date.now();
}
