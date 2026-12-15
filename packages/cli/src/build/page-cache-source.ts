import { quotedPath } from "./posix-path.ts";

export function pageCacheGenerationId(): string {
  return crypto.randomUUID();
}

export function pageCacheModuleSource(): string {
  return [
    "// kamski build が生成するページキャッシュの共有モジュール。手で編集しないこと。",
    'import { createMemoryPageCacheStore, type PageCacheStore } from "@kamski-js/stores";',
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

export function pageCacheImportLine(pageCacheFile: string): string {
  return `import { bindPageCacheStore, currentPageCacheStore, invalidatePageCache as invalidateBoundPageCache } from ${quotedPath(pageCacheFile)};`;
}

export function pageCacheDeclLines(generation: string): string[] {
  return [
    `const pageCacheGeneration = ${JSON.stringify(generation)};`,
    "const pageCacheDecls = new Map<string, { declaration: NormalizedPageCache; keyPrefix: string }>();",
  ];
}

export function pageCacheSource(options: {
  hasServerFile: boolean;
  dev?: boolean | undefined;
}): string[] {
  const lines: string[] = [];
  if (options.hasServerFile) {
    lines.push("const pageCacheStoreDeclaration: unknown = serverDeclaration.pageCacheStore;");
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
