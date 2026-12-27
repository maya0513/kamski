import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { type KamskiConfig, resolveConfig } from "@kamski-js/frontend/internal";
import { defaultImageTransformer } from "@kamski-js/images";

import { resolveImageTransformer } from "./build/image-generation.ts";
import { FAKE_TRANSFORMER, makeImageApp, runGenerate } from "./image.test-helpers.ts";

const FAKE_TRANSFORMER_DEFAULT = FAKE_TRANSFORMER.replace(
  "export const transformer =",
  "export default",
);

describe("generateImages with no source images", () => {
  it("writes an empty manifest when the images directory does not exist", async () => {
    const root = await makeImageApp({});
    const { files, manifest, staging } = await runGenerate(root, resolveConfig({}));
    expect(manifest).toEqual({});
    expect(files).toEqual([]);
    const manifestSource = await readFile(join(staging, "images.ts"), "utf8");
    expect(manifestSource).toContain("export const imageManifest: ImageManifest = {};");
  });

  it("ignores files that are not images", async () => {
    const root = await makeImageApp({ "images/notes.txt": "hello" });
    const { files, manifest } = await runGenerate(root, resolveConfig({}));
    expect(manifest).toEqual({});
    expect(files).toEqual([]);
  });
});

describe("generateImages with a custom transformer", () => {
  it("generates webp and original-format variants below the intrinsic width", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/hero.png": "1000x500",
    });
    const config = resolveConfig({
      images: { quality: 70, transformer: "fake-transformer.ts", widths: [640, 320, 640] },
    });
    const { files, manifest, staging } = await runGenerate(root, config);
    expect(manifest).toEqual({
      "hero.png": {
        height: 500,
        variants: [
          { format: "webp", src: "/images/hero-320w.webp", width: 320 },
          { format: "png", src: "/images/hero-320w.png", width: 320 },
          { format: "webp", src: "/images/hero-640w.webp", width: 640 },
          { format: "png", src: "/images/hero-640w.png", width: 640 },
          { format: "webp", src: "/images/hero-1000w.webp", width: 1000 },
          { format: "png", src: "/images/hero.png", width: 1000 },
        ],
        width: 1000,
      },
    });
    expect(files).toEqual([
      "images/hero-1000w.webp",
      "images/hero-320w.png",
      "images/hero-320w.webp",
      "images/hero-640w.png",
      "images/hero-640w.webp",
      "images/hero.png",
    ]);
    const variant = await readFile(join(staging, "images", "hero-320w.webp"), "utf8");
    expect(variant).toBe("enc:webp:320x160:q70");
    const sourceSize = await readFile(join(staging, "images", "hero.png"), "utf8");
    expect(sourceSize).toBe("enc:png:1000x500:q70");
    const manifestSource = await readFile(join(staging, "images.ts"), "utf8");
    expect(manifestSource).toContain('"/images/hero-640w.png"');
  });

  it("uses the default widths and quality when not configured", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/small.png": "100x50",
    });
    const config = resolveConfig({ images: { transformer: "fake-transformer.ts" } });
    const { manifest, staging } = await runGenerate(root, config);
    expect(manifest).toEqual({
      "small.png": {
        height: 50,
        variants: [
          { format: "webp", src: "/images/small-100w.webp", width: 100 },
          { format: "png", src: "/images/small.png", width: 100 },
        ],
        width: 100,
      },
    });
    const variant = await readFile(join(staging, "images", "small-100w.webp"), "utf8");
    expect(variant).toBe("enc:webp:100x50:q80");
  });

  it("handles webp and jpeg sources and nested directories", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/blog/photo.jpg": "400x200",
      "images/icon.webp": "64x64",
    });
    const config = resolveConfig({
      images: { transformer: "fake-transformer.ts", widths: [320] },
    });
    const { files, manifest, staging } = await runGenerate(root, config);
    expect(manifest).toEqual({
      "blog/photo.jpg": {
        height: 200,
        variants: [
          { format: "webp", src: "/images/blog/photo-320w.webp", width: 320 },
          { format: "jpeg", src: "/images/blog/photo-320w.jpg", width: 320 },
          { format: "webp", src: "/images/blog/photo-400w.webp", width: 400 },
          { format: "jpeg", src: "/images/blog/photo.jpg", width: 400 },
        ],
        width: 400,
      },
      "icon.webp": {
        height: 64,
        variants: [{ format: "webp", src: "/images/icon.webp", width: 64 }],
        width: 64,
      },
    });
    expect(files).toContain("images/blog/photo-320w.jpg");
    expect(files).toContain("images/blog/photo.jpg");
    expect(files).toContain("images/icon.webp");
    const photo = await readFile(join(staging, "images", "blog", "photo.jpg"), "utf8");
    expect(photo).toBe("enc:jpeg:400x200:q80");
    const icon = await readFile(join(staging, "images", "icon.webp"), "utf8");
    expect(icon).toBe("enc:webp:64x64:q80");
  });

  it("accepts a default export as the transformer", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER_DEFAULT,
      "images/hero.png": "10x10",
    });
    const config = resolveConfig({ images: { transformer: "fake-transformer.ts" } });
    const { manifest } = await runGenerate(root, config);
    expect(Object.keys(manifest as object)).toEqual(["hero.png"]);
  });
});

describe("generateImages with the default transformer", () => {
  it("re-encodes the source-size source-format variant without source metadata", async () => {
    const encoded = await defaultImageTransformer.encode(
      { data: new Uint8ClampedArray(8 * 6 * 4).fill(180), height: 6, width: 8 },
      "jpeg",
      90,
    );
    const marker = new TextEncoder().encode("kamski-metadata-marker");
    const comment = new Uint8Array(marker.length + 4);
    comment.set([255, 254, 0, marker.length + 2], 0);
    comment.set(marker, 4);
    const source = new Uint8Array(encoded.length + comment.length);
    source.set(encoded.subarray(0, 2), 0);
    source.set(comment, 2);
    source.set(encoded.subarray(2), comment.length + 2);
    expect(new TextDecoder().decode(source)).toContain("kamski-metadata-marker");
    const root = await makeImageApp({});
    await mkdir(join(root, "images"), { recursive: true });
    await writeFile(join(root, "images", "hero.jpg"), source);
    const config = resolveConfig({ images: { quality: 70, widths: [4] } });
    const { files, manifest, staging } = await runGenerate(root, config);
    expect(files).toContain("images/hero.jpg");
    expect(manifest).toEqual({
      "hero.jpg": {
        height: 6,
        variants: [
          { format: "webp", src: "/images/hero-4w.webp", width: 4 },
          { format: "jpeg", src: "/images/hero-4w.jpg", width: 4 },
          { format: "webp", src: "/images/hero-8w.webp", width: 8 },
          { format: "jpeg", src: "/images/hero.jpg", width: 8 },
        ],
        width: 8,
      },
    });
    const output = await readFile(join(staging, "images", "hero.jpg"));
    expect(new TextDecoder().decode(output)).not.toContain("kamski-metadata-marker");
    expect(output).not.toEqual(Buffer.from(source));
  });
});

describe("resolveImageTransformer", () => {
  it("returns the default transformer when none is configured", async () => {
    const root = await makeImageApp({});
    await expect(resolveImageTransformer(root, resolveConfig({}))).resolves.toBe(
      defaultImageTransformer,
    );
  });

  it("names the declaration when the transformer module fails to load", async () => {
    const root = await makeImageApp({
      "throwing-transformer.ts": 'throw new Error("transformer exploded");\n',
    });
    const failure = await resolveImageTransformer(
      root,
      resolveConfig({ images: { transformer: "throwing-transformer.ts" } }),
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(
      "images.transformer module throwing-transformer.ts failed to load",
    );
    expect((failure as Error).message).toContain("transformer exploded");
  });

  it("rejects modules that do not export a transformer", async () => {
    const root = await makeImageApp({
      "bad-empty.ts": "export const nothing = 1;\n",
      "bad-shape.ts": "export const transformer = { decode: 1, encode: 2, resize: 3 };\n",
      "bad-partial.ts": "export const transformer = { decode: async () => null };\n",
      "bad-string.ts": 'export const transformer = "nope";\n',
    });
    const badFiles = ["bad-empty.ts", "bad-shape.ts", "bad-partial.ts", "bad-string.ts"];
    await Promise.all(
      badFiles.map(async (file) => {
        await expect(
          resolveImageTransformer(root, resolveConfig({ images: { transformer: file } })),
        ).rejects.toThrow(`images.transformer module ${file} must export a transformer`);
      }),
    );
  });
});

async function makeCacheApp(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-images-cache-"));
  await mkdir(join(root, "node_modules"), { recursive: true });
  await mkdir(join(root, "images"), { recursive: true });
  const png = await readFile(new URL("fixtures/mini-media/images/hero.png", import.meta.url));
  await writeFile(join(root, "images", "hero.png"), png);
  return root;
}

function cacheConfig(): KamskiConfig {
  return resolveConfig({ images: { widths: [4] } });
}

async function cacheEntryDir(root: string): Promise<string> {
  const base = join(root, "node_modules", ".cache", "kamski", "images"),
    entries = await readdir(base);
  expect(entries).toHaveLength(1);
  return join(base, entries[0] ?? "");
}

describe("generateImages with the variant cache", () => {
  it("reuses cached variants without decoding again", async () => {
    const root = await makeCacheApp();
    const first = await runGenerate(root, cacheConfig());
    expect(first.files).toContain("images/hero-4w.webp");
    const entryDir = await cacheEntryDir(root);
    expect(existsSync(join(entryDir, "meta.json"))).toBe(true);
    const firstVariant = await readFile(
      join(root, ".kamski", "internal", "images", "hero-4w.webp"),
    );
    const firstSourceSize = await readFile(join(root, ".kamski", "internal", "images", "hero.png"));
    expect(first.files).toContain("images/hero.png");
    const descriptor = Object.getOwnPropertyDescriptor(defaultImageTransformer, "decode");
    Object.defineProperty(defaultImageTransformer, "decode", {
      value: async () => {
        await Promise.reject(new Error("decode must not be called on a cache hit"));
      },
    });
    await rm(join(root, ".kamski", "internal", "images"), { recursive: true });
    try {
      const second = await runGenerate(root, cacheConfig());
      expect(second.manifest).toEqual(first.manifest);
      expect(second.files).toEqual(first.files);
    } finally {
      if (descriptor !== undefined) {
        Object.defineProperty(defaultImageTransformer, "decode", descriptor);
      }
    }
    const secondVariant = await readFile(
      join(root, ".kamski", "internal", "images", "hero-4w.webp"),
    );
    expect(secondVariant).toEqual(firstVariant);
    const secondSourceSize = await readFile(
      join(root, ".kamski", "internal", "images", "hero.png"),
    );
    expect(secondSourceSize).toEqual(firstSourceSize);
  });

  const corruptions: [string, string][] = [
    ["not JSON", "not json"],
    ["not an object", "42"],
    ["entry is not an object", JSON.stringify({ entry: 1, files: [] })],
    [
      "width is not a number",
      JSON.stringify({ entry: { height: 4, variants: [], width: "x" }, files: [] }),
    ],
    [
      "height is not a number",
      JSON.stringify({ entry: { height: "x", variants: [], width: 8 }, files: [] }),
    ],
    [
      "variants is not an array",
      JSON.stringify({ entry: { height: 4, variants: "x", width: 8 }, files: [] }),
    ],
    [
      "files is not an array",
      JSON.stringify({ entry: { height: 4, variants: [], width: 8 }, files: "x" }),
    ],
  ];
  for (const [name, bad] of corruptions) {
    it(`regenerates when the cache meta is malformed (${name})`, async () => {
      const root = await makeCacheApp();
      const first = await runGenerate(root, cacheConfig());
      const metaFile = join(await cacheEntryDir(root), "meta.json");
      await writeFile(metaFile, bad);
      const again = await runGenerate(root, cacheConfig());
      expect(again.manifest).toEqual(first.manifest);
      expect(again.files).toEqual(first.files);
    });
  }

  it("falls back to generation when a cached variant file is missing", async () => {
    const root = await makeCacheApp();
    const first = await runGenerate(root, cacheConfig());
    const entryDir = await cacheEntryDir(root);
    await rm(join(entryDir, "images", "hero-4w.webp"));
    const second = await runGenerate(root, cacheConfig());
    expect(second.manifest).toEqual(first.manifest);
    const variant = await readFile(join(root, ".kamski", "internal", "images", "hero-4w.webp"));
    expect(variant.length).toBeGreaterThan(0);
  });

  it("generates normally when the cache location is unusable", async () => {
    const root = await makeCacheApp();
    const cacheBase = join(root, "node_modules", ".cache", "kamski");
    await mkdir(cacheBase, { recursive: true });
    await writeFile(join(cacheBase, "images"), "occupied");
    const result = await runGenerate(root, cacheConfig());
    expect(result.files).toContain("images/hero-4w.webp");
    const variant = await readFile(join(root, ".kamski", "internal", "images", "hero-4w.webp"));
    expect(variant.length).toBeGreaterThan(0);
  });
});
