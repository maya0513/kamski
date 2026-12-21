const MAX_CACHE_ENTRIES = 512;

export interface StaticHitCache<T extends { body: Uint8Array } | null> {
  get(pathname: string): T | undefined;
  store(pathname: string, hit: T): void;
  touch(pathname: string, hit: T): void;
}

export function createStaticHitCache<T extends { body: Uint8Array } | null>(
  maxBytes: number,
): StaticHitCache<T> {
  const cache = new Map<string, T>();
  let cacheBytes = 0;
  return {
    get: (pathname: string): T | undefined => cache.get(pathname),
    store: (pathname: string, hit: T): void => {
      const bytes = hit?.body.byteLength ?? 0;
      if (bytes > maxBytes) {
        return;
      }
      const previous = cache.get(pathname);
      if (previous !== undefined) {
        cacheBytes -= previous?.body.byteLength ?? 0;
        cache.delete(pathname);
      }
      while (cache.size >= MAX_CACHE_ENTRIES || cacheBytes + bytes > maxBytes) {
        const oldest = String(cache.keys().next().value),
          evicted = cache.get(oldest);
        cacheBytes -= evicted?.body.byteLength ?? 0;
        cache.delete(oldest);
      }
      cache.set(pathname, hit);
      cacheBytes += bytes;
    },
    touch: (pathname: string, hit: T): void => {
      cache.delete(pathname);
      cache.set(pathname, hit);
    },
  };
}
