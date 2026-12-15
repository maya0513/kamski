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
    put: async (id, value, ttlSeconds): Promise<void> => {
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
    },
    take: async (id): Promise<T | null> => {
      const entry = entries.get(id);
      entries.delete(id);
      if (entry === undefined || entry.expiresAt <= Date.now()) {
        return null;
      }
      return entry.value;
    },
  };
}
