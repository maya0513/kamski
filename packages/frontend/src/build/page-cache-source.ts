export function pageCacheGenerationId(): string {
  return crypto.randomUUID();
}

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
    "const pageCacheDecls = new Map<string, { declaration: NormalizedPageCache; keyPrefix: string }>();",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  if (mod.cache !== undefined) {",
    String.raw`    pageCacheDecls.set(pattern, { declaration: normalizePageCache(pattern, mod.cache), keyPrefix: pageCacheGeneration + "\n" + pattern + "\n" });`,
    "  }",
    "}",
    `import { bindPageCacheStore, currentPageCacheStore, invalidatePageCache as invalidateBoundPageCache } from ${JSON.stringify(pageCacheFile)};`,
  ];
  if (options.hasServerFile) {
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
        ? ['const devPageCachePrefix = "dev:" + crypto.randomUUID() + ":";']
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
    );
  } else {
    lines.push(
      "function ensurePageCacheStore(): PageCacheStore {",
      "  return currentPageCacheStore();",
      "}",
    );
  }
  lines.push(
    "export async function invalidatePageCache(tags: string[]): Promise<void> {",
    "  ensurePageCacheStore();",
    "  await invalidateBoundPageCache(tags);",
    "}",
  );
  return lines;
}
