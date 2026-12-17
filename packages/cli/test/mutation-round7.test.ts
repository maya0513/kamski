import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { loadAppConfig } from "../src/build/prepare-build.ts";
import {
  scanWorkersVariants,
  writeVariantCheckFiles,
  type WorkersVariantPair,
} from "../src/build/workers-variants.ts";
import { createMemoryPageCacheStore, type CachedPage } from "@kamski-js/stores";
import {
  createPageCache,
  MAX_PAGE_CACHE_BYTES,
  validateCachedPage,
} from "@kamski-js/stores/internal";

function page(title: string, bodyHtml: string, islands: CachedPage["page"]["islands"] = []) {
  return { meta: undefined, page: { bodyHtml, islands }, title };
}

describe("page cache byte budget boundaries", () => {
  it("defaults to a 32 MiB budget", async () => {
    expect(MAX_PAGE_CACHE_BYTES).toBe(32 * 1024 * 1024);
    const store = createMemoryPageCacheStore();
    const value = page("t", "x".repeat(4096));
    await store.set("k", value, { tags: [], ttlMs: 60_000 });
    expect(await store.get("k")).toEqual(value);
    const cache = createPageCache<string>();
    cache.set("k", "x".repeat(4096), { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("k", 0)).toHaveLength(4096);
  });

  it("releases the byte budget of invalidated entries", () => {
    const cache = createPageCache<string>(1000, 10);
    cache.set("a", "123456", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "1234", { now: 0, tags: [], ttlMs: 1000 });
    cache.invalidateTags(["t"]);
    cache.set("c", "123456", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("b", 0)).toBe("1234");
    expect(cache.get("c", 0)).toBe("123456");
  });

  it("counts title, body, and every island field toward the budget", async () => {
    const titleBody = createMemoryPageCacheStore(50);
    await titleBody.set("k", page("t".repeat(10), "x".repeat(90)), {
      tags: [],
      ttlMs: 60_000,
    });
    expect(await titleBody.get("k")).toBeUndefined();
    const island = {
      id: 0,
      name: "n".repeat(10),
      props: "p".repeat(10),
      src: "s".repeat(10),
      trigger: "t".repeat(10),
    };
    const withIsland = createMemoryPageCacheStore(30);
    await withIsland.set("k", page("t", "x", [island]), { tags: [], ttlMs: 60_000 });
    expect(await withIsland.get("k")).toBeUndefined();
    const exact = createMemoryPageCacheStore(42);
    const value = page("t", "x", [island]);
    await exact.set("k", value, { tags: [], ttlMs: 60_000 });
    expect(await exact.get("k")).toEqual(value);
  });

  it("rejects non-object cached pages and non-object page fields", () => {
    const valid = page("t", "<p>x</p>");
    expect(validateCachedPage(valid)).toEqual(valid);
    const fn = Object.assign(() => {}, valid);
    expect(validateCachedPage(fn)).toBeUndefined();
    const pageFn = Object.assign(() => {}, { bodyHtml: "<p>x</p>", islands: [] });
    expect(validateCachedPage({ page: pageFn, title: "t" })).toBeUndefined();
    expect(validateCachedPage({ page: null, title: "t" })).toBeUndefined();
  });
});

async function makeTempApp(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-variants-r7-"));
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }),
  );
  return root;
}

const pair: WorkersVariantPair = {
  base: "/app/lib/kernel.ts",
  baseRelative: "lib/kernel.ts",
  variant: "/app/lib/kernel.workers.ts",
  variantRelative: "lib/kernel.workers.ts",
};

describe("workers variant scan and check files", () => {
  it("skips a nested public directory", async () => {
    const root = await makeTempApp({
      "lib/ok.ts": "export const ok = 1;\n",
      "lib/ok.workers.ts": "export const ok = 2;\n",
      "lib/public/x.ts": "export const x = 1;\n",
      "lib/public/x.workers.ts": "export const x = 2;\n",
    });
    const pairs = await scanWorkersVariants({ config: await loadAppConfig(root), root });
    expect(pairs.map((entry) => entry.baseRelative)).toEqual(["lib/ok.ts"]);
  });

  it("removes the check directory before resolving when no pairs remain", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-checks-r7-"));
    await mkdir(join(workDir, "internal", "variant-checks"), { recursive: true });
    await writeFile(join(workDir, "internal", "variant-checks", "stale.ts"), "export {};\n");
    await writeVariantCheckFiles({ pairs: [], workDir });
    expect(existsSync(join(workDir, "internal", "variant-checks"))).toBe(false);
    await writeVariantCheckFiles({ pairs: [], workDir });
    expect(existsSync(join(workDir, "internal", "variant-checks"))).toBe(false);
  });

  it("clears stale check directories recursively", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-checks-r7-"));
    await mkdir(join(workDir, "internal", "variant-checks", "stale-dir"), { recursive: true });
    await writeFile(
      join(workDir, "internal", "variant-checks", "stale-dir", "x.ts"),
      "export {};\n",
    );
    await writeVariantCheckFiles({ pairs: [pair], workDir });
    expect(existsSync(join(workDir, "internal", "variant-checks", "stale-dir"))).toBe(false);
    expect(existsSync(join(workDir, "internal", "variant-checks", "lib-kernel.ts"))).toBe(true);
  });
});
