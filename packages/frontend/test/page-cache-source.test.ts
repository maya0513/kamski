import { describe, expect, it } from "vite-plus/test";
import { pageCacheModuleSource, pageCacheSource } from "../src/build/page-cache-source.ts";

describe("pageCacheSource", () => {
  it("produces the exact page cache wiring lines without a server file", () => {
    expect(pageCacheSource("/app/.kamski/page-cache.ts", { hasServerFile: false })).toEqual([
      "const pageCacheDecls = new Map<string, NormalizedPageCache>();",
      "for (const [pattern, mod] of Object.entries(modules)) {",
      "  if (mod.cache !== undefined) {",
      "    pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
      "  }",
      "}",
      'import { bindPageCacheStore, currentPageCacheStore, invalidatePageCache as invalidateBoundPageCache } from "/app/.kamski/page-cache.ts";',
      "function ensurePageCacheStore(): PageCacheStore {",
      "  return currentPageCacheStore();",
      "}",
      "export async function invalidatePageCache(tags: string[]): Promise<void> {",
      "  ensurePageCacheStore();",
      "  await invalidateBoundPageCache(tags);",
      "}",
    ]);
  });

  it("resolves the declared store lazily with the worker env", () => {
    const lines = pageCacheSource("/app/.kamski/page-cache.ts", { hasServerFile: true });
    expect(lines).toContain(
      'const pageCacheStoreDeclaration: unknown = Reflect.get(appServer, "pageCacheStore");',
    );
    expect(lines).toContain("  assertPageCacheStoreDeclaration(pageCacheStoreDeclaration);");
    expect(lines).toContain("    pageCacheStoreResolved = true;");
    expect(lines).toContain(
      "      bindPageCacheStore(resolvePageCacheStore(pageCacheStoreDeclaration, workerEnv));",
    );
    expect(lines.join("\n")).not.toContain("devPageCachePrefix");
    expect(lines.join("\n")).not.toContain("createPrefixedPageCacheStore");
  });

  it("resolves the declared store in dev behind a per-build key prefix", () => {
    const lines = pageCacheSource("/app/.kamski/page-cache.ts", {
      dev: true,
      hasServerFile: true,
    });
    expect(lines).toContain("  assertPageCacheStoreDeclaration(pageCacheStoreDeclaration);");
    expect(lines).toContain(
      'const devPageCachePrefix = "dev:" + Date.now().toString(36) + ":" + Math.random().toString(36).slice(2) + ":";',
    );
    expect(lines).toContain(
      "      bindPageCacheStore(createPrefixedPageCacheStore(resolvePageCacheStore(pageCacheStoreDeclaration, workerEnv), devPageCachePrefix));",
    );
    expect(lines).toContain("  return currentPageCacheStore();");
  });
});

describe("pageCacheModuleSource", () => {
  it("produces the shared page cache module holding the store", () => {
    expect(pageCacheModuleSource("/fw/internal.ts")).toBe(
      [
        "// kamski build が生成するページキャッシュの共有モジュール。手で編集しないこと。",
        'import { createMemoryPageCacheStore, type PageCacheStore } from "/fw/internal.ts";',
        "let pageCacheStore: PageCacheStore = createMemoryPageCacheStore();",
        "export function bindPageCacheStore(store: PageCacheStore): void {",
        "  pageCacheStore = store;",
        "}",
        "export function currentPageCacheStore(): PageCacheStore {",
        "  return pageCacheStore;",
        "}",
        "export async function invalidatePageCache(tags: string[]): Promise<void> {",
        "  await pageCacheStore.invalidateTags(tags);",
        "}",
        "",
      ].join("\n"),
    );
  });
});
