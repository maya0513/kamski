import { describe, expect, it } from "vite-plus/test";
import { serverEntrySource } from "../src/build/server-entry.ts";

function entryWithFeeds(feedsFiles: string[]): string {
  return serverEntrySource({
    appFile: null,
    backendRouteTable: null,
    backendDispatch: null,
    backendIndex: null,
    endpointsAbsDir: "/app/endpoints",
    endpointsFiles: [],
    errorFile: null,
    feedsAbsDir: "/app/feeds",
    feedsFiles,
    frameworkInternal: "/fw/internal.ts",
    pageCacheFile: "/app/.kamski/page-cache.ts",
    imagesManifestFile: "/app/.kamski/images.ts",
    islandFiles: [],
    islandsAbsDir: "/app/islands",
    layouts: [],
    notfoundFile: null,
    openapi: null,
    pages: [{ pattern: "/", file: "index.tsx" }],
    root: "/app",
    routesDir: "routes",
    serverFile: null,
  });
}

describe("serverEntrySource feed wiring", () => {
  it("wires feed declarations and the image manifest into the entry", () => {
    const source = entryWithFeeds(["blog.ts"]);
    expect(source).toContain('import feed0 from "/app/feeds/blog.ts";');
    expect(source).toContain('import { imageManifest } from "/app/.kamski/images.ts";');
    expect(source).toContain('assertFeedDefinition(feed0, "blog.ts"),');
    expect(source).toContain("export async function renderFeeds()");
    expect(source).toContain("renderFeed(definition, { ctx })");
  });

  it("emits an empty renderFeeds when no feeds exist", () => {
    const source = entryWithFeeds([]);
    expect(source).toContain("export async function renderFeeds()");
    expect(source).toContain("  return [];");
    expect(source).not.toContain("assertFeedDefinition(feed");
  });

  it("defaults the feeds directory and the manifest path from the root", () => {
    const source = serverEntrySource({
      appFile: null,
      backendRouteTable: null,
      backendDispatch: null,
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      frameworkInternal: "/fw/internal.ts",
      pageCacheFile: "/app/.kamski/page-cache.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pages: [{ pattern: "/", file: "index.tsx" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(source).toContain('import { imageManifest } from "/app/.kamski/images.ts";');
  });
});
