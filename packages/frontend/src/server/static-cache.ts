export interface StaticHit {
  assetPath?: string | undefined;
  body: Uint8Array;
}

export interface AssetHit extends StaticHit {
  assetPath: string;
}

export interface StaticHitCache<Hit extends StaticHit = StaticHit> {
  get(pathname: string): Hit | null | undefined;
  store(pathname: string, hit: Hit | null): void;
  touch(pathname: string, hit: Hit): void;
}

export function createStaticHitCache<Hit extends StaticHit = StaticHit>(
  maxBytes: number,
  maxEntries = Number.POSITIVE_INFINITY,
): StaticHitCache<Hit> {
  const entries = new Map<string, Hit | null>();
  let total = 0;
  const cost = (hit: Hit | null): number => hit?.body.byteLength ?? 0;
  function evict(): void {
    for (const oldest of entries.keys()) {
      if (total <= maxBytes && entries.size <= maxEntries) {
        break;
      }
      total -= cost(entries.get(oldest) ?? null);
      entries.delete(oldest);
    }
  }
  return {
    get: (pathname) => entries.get(pathname),
    store(pathname, hit): void {
      if (hit !== null && hit.body.byteLength > maxBytes) {
        return;
      }
      const previous = entries.get(pathname);
      if (previous !== undefined) {
        total -= cost(previous);
        entries.delete(pathname);
      }
      entries.set(pathname, hit);
      total += cost(hit);
      evict();
    },
    touch(pathname, hit): void {
      if (entries.get(pathname) === hit) {
        entries.delete(pathname);
        entries.set(pathname, hit);
      }
    },
  };
}
