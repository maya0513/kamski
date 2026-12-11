import { serverEntrySource } from "../src/build/server-entry.ts";

type ServerEntryArgs = Parameters<typeof serverEntrySource>[0];

export function serverEntryArgs(overrides: Partial<ServerEntryArgs> = {}): ServerEntryArgs {
  return {
    appFile: null,
    endpointsAbsDir: "/app/endpoints",
    endpointsFiles: [],
    errorFile: null,
    frameworkInternal: "/fw/internal.ts",
    frameworkMarkdown: "/fw/render/markdown.ts",
    islandFiles: [],
    islandsAbsDir: "/app/islands",
    layouts: [],
    notfoundFile: null,
    openapi: null,
    pageCacheFile: "/app/.kamski/page-cache.ts",
    pages: [],
    root: "/app",
    routesDir: "routes",
    serverFile: null,
    ...overrides,
  };
}

export function serverEntryWith(overrides: Partial<ServerEntryArgs> = {}): string {
  return serverEntrySource(serverEntryArgs(overrides));
}
