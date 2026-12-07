interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: readonly string[];
}

export class PageCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  public get(key: string, now: number): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  public set(
    key: string,
    value: T,
    options: { ttlMs: number; tags: readonly string[]; now: number },
  ): void {
    this.entries.set(key, { expiresAt: options.now + options.ttlMs, tags: options.tags, value });
  }

  public invalidateTags(tags: readonly string[]): void {
    const wanted = new Set(tags);
    for (const [key, entry] of this.entries) {
      if (entry.tags.some((tag) => wanted.has(tag))) {
        this.entries.delete(key);
      }
    }
  }

  public clear(): void {
    this.entries.clear();
  }

  public get size(): number {
    return this.entries.size;
  }
}

export function cacheKeyFor(pattern: string, pathname: string): string {
  return `${pattern}\n${pathname}`;
}

export function requestMayUseCache(request: Request): boolean {
  return request.headers.get("authorization") === null && request.headers.get("cookie") === null;
}
