import { describe, expect, it } from "vite-plus/test";
import { serverEntryWith } from "./server-entry.test-helpers.ts";

function entryWithFeeds(feedsFiles: string[]): string {
  return serverEntryWith({
    feedsAbsDir: "/app/feeds",
    feedsFiles,
    imagesManifestFile: "/app/.kamski/internal/images.ts",
    pages: [{ pattern: "/", file: "index.tsx" }],
  });
}

describe("serverEntrySource feed wiring", () => {
  it("wires feed declarations and the image manifest into the entry", () => {
    const source = entryWithFeeds(["blog.ts"]);
    expect(source).toContain('import feed0 from "/app/feeds/blog.ts";');
    expect(source).toContain('import { imageManifest } from "/app/.kamski/internal/images.ts";');
    expect(source).toContain('assertFeedDefinition(feed0, "blog.ts"),');
    expect(source).toContain("export async function renderFeeds(config: KamskiConfig)");
    expect(source).toContain("renderFeed(definition, { ctx, locale }, config.i18n)");
  });

  it("emits an empty renderFeeds when no feeds exist", () => {
    const source = entryWithFeeds([]);
    expect(source).toContain("export async function renderFeeds(_config: KamskiConfig)");
    expect(source).toContain("  return [];");
    expect(source).not.toContain("assertFeedDefinition(feed");
  });

  it("defaults the feeds directory and the manifest path from the root", () => {
    const source = serverEntryWith({ pages: [{ pattern: "/", file: "index.tsx" }] });
    expect(source).toContain('import { imageManifest } from "/app/.kamski/internal/images.ts";');
  });
});
