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
  updateIfPresent?:
    | ((id: string, data: T, options?: SessionStoreSetOptions) => Promise<boolean>)
    | undefined;
}

export class ExpiryTracker {
  private earliest = Number.POSITIVE_INFINITY;

  public isDue(now: number): boolean {
    return this.earliest <= now;
  }

  public observe(expiresAt: number | undefined): void {
    if (expiresAt !== undefined && expiresAt < this.earliest) {
      this.earliest = expiresAt;
    }
  }

  public reset(earliest: unknown): void {
    this.earliest = typeof earliest === "number" ? earliest : Number.POSITIVE_INFINITY;
  }
}

export function earliestFromD1Batch(
  results: readonly { results: readonly Record<string, unknown>[] }[],
): unknown {
  return results.at(-1)?.results[0]?.earliest;
}

function cloneData<T>(data: T): T {
  try {
    return structuredClone(data);
  } catch {
    return data;
  }
}

export function createMemorySessionStore<T>(storeOptions?: {
  maxEntries?: number;
}): SessionStore<T> {
  const maxEntries = storeOptions?.maxEntries ?? 100_000;
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new TypeError("maxEntries must be a positive integer");
  }
  const sessions = new Map<string, { data: T; expiresAt: number | undefined }>();
  const tracker = new ExpiryTracker();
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
      return { data: cloneData(entry.data), expiresAt: entry.expiresAt };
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
      const expiresAt =
        options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000;
      if (!sessions.has(id) && sessions.size >= maxEntries) {
        const oldest = String(sessions.keys().next().value);
        sessions.delete(oldest);
      }
      sessions.set(id, { data: cloneData(data), expiresAt });
      tracker.observe(expiresAt);
    },
    updateIfPresent: async (
      id: string,
      data: T,
      options?: SessionStoreSetOptions,
    ): Promise<boolean> => {
      const now = Date.now(),
        entry = sessions.get(id);
      if (entry === undefined) {
        return false;
      }
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
        sessions.delete(id);
        return false;
      }
      const expiresAt =
        options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000;
      sessions.set(id, { data: cloneData(data), expiresAt });
      tracker.observe(expiresAt);
      return true;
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
