import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import type { DevContext } from "../src/dev/dev.ts";
import { isIslandOnlyChange, snapshotSources, snapshotsEqual } from "../src/dev/dev-watch.ts";

async function makeApp(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-watch-"));
  const dirs = ["routes", "islands", "endpoints", "feeds", "images"];
  await Promise.all(
    dirs.map(async (dir) => {
      await mkdir(join(root, dir), { recursive: true });
    }),
  );
  await writeFile(join(root, "routes", "index.tsx"), "page");
  await writeFile(join(root, "islands", "Counter.tsx"), "island");
  await writeFile(join(root, "feeds", "blog.ts"), "feed v1");
  await writeFile(join(root, "images", "hero.png"), "png-bytes");
  await writeFile(join(root, "kamski.config.ts"), "config");
  return root;
}

function fakeCtx(root: string): DevContext {
  const config = resolveConfig({});
  return {
    assetsDir: join(root, "assets"),
    bundleFile: join(root, "bundle.js"),
    clients: new Set(),
    config,
    root,
    stamp: 0,
    status: { error: "not built" },
    vite: null,
    workDir: join(root, ".kamski"),
  };
}

describe("snapshotSources", () => {
  it("watches routes, islands, endpoints, feeds, images, and the config file", async () => {
    const root = await makeApp();
    const snapshot = await snapshotSources(fakeCtx(root));
    const keys = [...snapshot.keys()];
    expect(keys).toContain(join(root, "routes", "index.tsx"));
    expect(keys).toContain(join(root, "islands", "Counter.tsx"));
    expect(keys).toContain(join(root, "feeds", "blog.ts"));
    expect(keys).toContain(join(root, "images", "hero.png"));
    expect(keys).toContain(join(root, "kamski.config.ts"));
    // No server file exists in this fixture, so it is not watched.
    expect(keys).not.toContain(join(root, "kamski.server.ts"));
  });

  it("skips files that vanish before they can be inspected", async () => {
    const root = await makeApp();
    await symlink(join(root, "routes", "missing-target.tsx"), join(root, "routes", "gone.tsx"));
    const snapshot = await snapshotSources(fakeCtx(root));
    const keys = [...snapshot.keys()];
    expect(keys).not.toContain(join(root, "routes", "gone.tsx"));
    expect(keys).toContain(join(root, "routes", "index.tsx"));
  });

  it("detects changes in feed and image files as structural changes", async () => {
    const root = await makeApp();
    const ctx = fakeCtx(root);
    const before = await snapshotSources(ctx);
    expect(snapshotsEqual(before, await snapshotSources(ctx))).toBe(true);
    await writeFile(join(root, "feeds", "blog.ts"), "feed v2 with more bytes");
    const afterFeed = await snapshotSources(ctx);
    expect(snapshotsEqual(before, afterFeed)).toBe(false);
    const islandsPrefix = join(root, "islands");
    expect(isIslandOnlyChange(before, afterFeed, islandsPrefix)).toBe(false);
    await writeFile(join(root, "images", "hero.png"), "different png bytes here");
    const afterImage = await snapshotSources(ctx);
    expect(snapshotsEqual(afterFeed, afterImage)).toBe(false);
    expect(isIslandOnlyChange(afterFeed, afterImage, islandsPrefix)).toBe(false);
  });

  it("classifies an island-only edit as an island-only change", async () => {
    const root = await makeApp();
    const ctx = fakeCtx(root);
    const before = await snapshotSources(ctx);
    await writeFile(join(root, "islands", "Counter.tsx"), "island v2 changed");
    const after = await snapshotSources(ctx);
    expect(isIslandOnlyChange(before, after, join(root, "islands"))).toBe(true);
    // No change at all is not an island-only change either.
    expect(isIslandOnlyChange(before, before, join(root, "islands"))).toBe(false);
    // A size difference (file added) is structural.
    const bigger = new Map([...after, [join(root, "routes", "new.tsx"), "0:0"]]);
    expect(isIslandOnlyChange(after, bigger, join(root, "islands"))).toBe(false);
  });
});
