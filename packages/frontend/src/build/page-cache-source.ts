export function pageCacheModuleSource(frameworkInternal: string): string {
  return [
    "// kamski build が生成するページキャッシュの共有モジュール。手で編集しないこと。",
    `import { createMemoryPageCacheStore, type PageCacheStore } from ${JSON.stringify(frameworkInternal)};`,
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
  ].join("\n");
}

export function pageCacheSource(
  pageCacheFile: string,
  options: { hasServerFile: boolean; dev?: boolean | undefined; generation: string },
): string[] {
  const lines = [
    `const pageCacheGeneration = ${JSON.stringify(options.generation)};`,
    "const pageCacheDecls = new Map<string, NormalizedPageCache>();",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  if (mod.cache !== undefined) {",
    "    pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
    "  }",
    "}",
    `import { bindPageCacheStore, currentPageCacheStore, invalidatePageCache as invalidateBoundPageCache } from ${JSON.stringify(pageCacheFile)};`,
  ];
  if (!options.hasServerFile) {
    lines.push(
      "function ensurePageCacheStore(): PageCacheStore {",
      "  return currentPageCacheStore();",
      "}",
      "export async function invalidatePageCache(tags: string[]): Promise<void> {",
      "  ensurePageCacheStore();",
      "  await invalidateBoundPageCache(tags);",
      "}",
    );
    return lines;
  }
  lines.push(
    'const pageCacheStoreDeclaration: unknown = Reflect.get(appServer, "pageCacheStore");',
    "if (pageCacheStoreDeclaration !== undefined) {",
    "  assertPageCacheStoreDeclaration(pageCacheStoreDeclaration);",
    "}",
  );
  const bindLine =
    options.dev === true
      ? "      bindPageCacheStore(createPrefixedPageCacheStore(resolvePageCacheStore(pageCacheStoreDeclaration, workerEnv), devPageCachePrefix));"
      : "      bindPageCacheStore(resolvePageCacheStore(pageCacheStoreDeclaration, workerEnv));";
  lines.push(
    "let pageCacheStoreResolved = false;",
    ...(options.dev === true
      ? [
          'const devPageCachePrefix = "dev:" + Date.now().toString(36) + ":" + Math.random().toString(36).slice(2) + ":";',
        ]
      : []),
    "function ensurePageCacheStore(): PageCacheStore {",
    "  if (!pageCacheStoreResolved) {",
    "    pageCacheStoreResolved = true;",
    "    if (pageCacheStoreDeclaration !== undefined) {",
    bindLine,
    "    }",
    "  }",
    "  return currentPageCacheStore();",
    "}",
    "export async function invalidatePageCache(tags: string[]): Promise<void> {",
    "  ensurePageCacheStore();",
    "  await invalidateBoundPageCache(tags);",
    "}",
  );
  return lines;
}
