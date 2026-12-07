/**
 * Load ページの明示キャッシュの置き場（ランタイム内のメモリ）。
 *
 * 宣言したページ（prerender = false + cache export）の描画結果を、
 * キー（パターンとパス）ごとに TTL 付きで保持する。再検証は単純で、
 * TTL が切れたら load を再実行する。タグによる一括無効化は、
 * 生成エントリが export する invalidatePageCache から届く。
 *
 * 安全側の規則：Authorization / Cookie ヘッダのある要求では、
 * 宣言したページでもキャッシュを使わない（requestMayUseCache）。
 * 認証が絡むページの結果が共有キャッシュに入る事故を、宣言の
 * ミスではなく仕組みで防ぐためである。
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  tags: readonly string[];
}

/** TTL 付きのメモリ内キャッシュ。時刻は呼び出し側が渡す（検証可能にするため）。 */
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

  /** タグのどれかを持つ項目をすべて消す。 */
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

/** キャッシュのキー。パスが params を具体化した形であるため、キーはパスで足りる。 */
export function cacheKeyFor(pattern: string, pathname: string): string {
  return `${pattern}\n${pathname}`;
}

/**
 * その要求でキャッシュを使ってよいか。認証が絡む要求（Authorization /
 * Cookie ヘッダあり）では、宣言したページでも使わない。
 */
export function requestMayUseCache(request: Request): boolean {
  return request.headers.get("authorization") === null && request.headers.get("cookie") === null;
}
