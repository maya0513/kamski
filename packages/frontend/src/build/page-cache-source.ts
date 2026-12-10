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
  options: { hasServerFile: boolean; dev?: boolean | undefined },
): string[] {
  const lines = [
    "const pageCacheDecls = new Map<string, { ttlMs: number; tags: string[] }>();",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  if (mod.cache !== undefined) {",
    "    pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
    "  }",
    "}",
    `import { bindPageCacheStore, currentPageCacheStore, invalidatePageCache } from ${JSON.stringify(pageCacheFile)};`,
    "export { invalidatePageCache };",
  ];
  if (!options.hasServerFile) {
    lines.push(
      "function ensurePageCacheStore(): PageCacheStore {",
      "  return currentPageCacheStore();",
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
  if (options.dev === true) {
    lines.push(
      "// dev では宣言された保存先を使わず、メモリ内のストアだけを使う。",
      "// 編集が即座に反映されることが dev の前提であり、永続化された",
      "// ページが再構築や再起動をまたいで残るとその前提が崩れるため。",
      "function ensurePageCacheStore(): PageCacheStore {",
      "  return currentPageCacheStore();",
      "}",
    );
    return lines;
  }
  lines.push(
    "let pageCacheStoreResolved = false;",
    "function ensurePageCacheStore(): PageCacheStore {",
    "  if (!pageCacheStoreResolved) {",
    "    pageCacheStoreResolved = true;",
    "    if (pageCacheStoreDeclaration !== undefined) {",
    "      bindPageCacheStore(resolvePageCacheStore(pageCacheStoreDeclaration, workerEnv));",
    "    }",
    "  }",
    "  return currentPageCacheStore();",
    "}",
  );
  return lines;
}
