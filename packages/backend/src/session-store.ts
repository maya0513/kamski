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

export function createMemorySessionStore<T>(): SessionStore<T> {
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
      return { data: entry.data, expiresAt: entry.expiresAt };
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
      sessions.set(id, { data, expiresAt });
      tracker.observe(expiresAt);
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
