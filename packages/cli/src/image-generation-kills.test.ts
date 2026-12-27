import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { resolveImageTransformer } from "./build/image-generation.ts";
import { FAKE_TRANSFORMER, makeImageApp, runGenerate } from "./image.test-helpers.ts";

const COUNTING_TRANSFORMER = `
function parseSize(text) {
  const [width, height] = text.split("x").map(Number);
  return { height, width };
}
function blank(width, height) {
  return { data: new Uint8ClampedArray(width * height * 4), height, width };
}
export const transformer = {
  async decode(data) {
    await Promise.resolve();
    const { height, width } = parseSize(new TextDecoder().decode(data));
    return blank(width, height);
  },
  async encode(image, format, quality) {
    await Promise.resolve();
    return new TextEncoder().encode("enc:" + format + ":" + image.width);
  },
  async resize(image, targetWidth) {
    await Promise.resolve();
    globalThis.resizeCalls = (globalThis.resizeCalls ?? 0) + 1;
    return blank(targetWidth, image.height);
  },
};
`;

describe("generateImages default widths and variant naming", () => {
  it("uses the full default width ladder for a large image", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/hero.png": "1000x500",
    });
    const config = resolveConfig({ images: { transformer: "fake-transformer.ts" } });
    const { manifest } = await runGenerate(root, config);
    const entry = (manifest as Record<string, { variants: { src: string }[] }>)["hero.png"];
    expect(entry?.variants.map((variant) => variant.src)).toContain("/images/hero-320w.webp");
    expect(entry?.variants.map((variant) => variant.src)).toContain("/images/hero-640w.webp");
    expect(entry?.variants.map((variant) => variant.src)).toContain("/images/hero-960w.webp");
  });

  it("strips only the last extension when naming variants of a dotted file", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/my.photo.png": "1000x500",
    });
    const config = resolveConfig({
      images: { transformer: "fake-transformer.ts", widths: [320] },
    });
    const { manifest } = await runGenerate(root, config);
    const entry = (manifest as Record<string, { variants: { src: string }[] }>)["my.photo.png"];
    expect(entry?.variants.map((variant) => variant.src)).toContain("/images/my.photo-320w.webp");
  });

  it("emits each format once when a configured width equals the intrinsic width", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/hero.png": "640x320",
    });
    const config = resolveConfig({
      images: { transformer: "fake-transformer.ts", widths: [640] },
    });
    const { manifest } = await runGenerate(root, config);
    const entry = (manifest as Record<string, { variants: unknown[] }>)["hero.png"];
    expect(entry?.variants).toHaveLength(2);
  });

  it("does not resize for the intrinsic width target", async () => {
    const host = globalThis as Record<string, unknown>;
    host.resizeCalls = 0;
    const root = await makeImageApp({
      "counting-transformer.ts": COUNTING_TRANSFORMER,
      "images/hero.png": "100x50",
    });
    const config = resolveConfig({
      images: { transformer: "counting-transformer.ts", widths: [50] },
    });
    await runGenerate(root, config);
    expect(host.resizeCalls).toBe(1);
  });
});

describe("resolveImageTransformer member checks", () => {
  it("rejects a null transformer export with the contract message", async () => {
    const root = await makeImageApp({
      "null-transformer.ts": "export const transformer = null;\n",
    });
    await expect(
      resolveImageTransformer(
        root,
        resolveConfig({ images: { transformer: "null-transformer.ts" } }),
      ),
    ).rejects.toThrow("must export a transformer");
  });

  it("rejects transformers with any single non-function member", async () => {
    const fn = "async () => null";
    const cases: Record<string, string> = {
      "bad-decode.ts": `export const transformer = { decode: 1, encode: ${fn}, resize: ${fn} };\n`,
      "bad-encode.ts": `export const transformer = { decode: ${fn}, encode: 2, resize: ${fn} };\n`,
      "bad-pair.ts": `export const transformer = { decode: 1, encode: ${fn}, resize: 2 };\n`,
      "bad-resize.ts": `export const transformer = { decode: ${fn}, encode: ${fn}, resize: 3 };\n`,
    };
    const root = await makeImageApp(cases);
    await Promise.all(
      Object.keys(cases).map(async (file) => {
        await expect(
          resolveImageTransformer(root, resolveConfig({ images: { transformer: file } })),
        ).rejects.toThrow("must export a transformer");
      }),
    );
  });
});

async function makeCacheApp(withNodeModules: boolean): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-images-cache-"));
  if (withNodeModules) {
    await mkdir(join(root, "node_modules"), { recursive: true });
  }
  await mkdir(join(root, "images"), { recursive: true });
  const png = await readFile(new URL("fixtures/mini-media/images/hero.png", import.meta.url));
  await writeFile(join(root, "images", "hero.png"), png);
  return root;
}

async function cacheEntries(root: string): Promise<string[]> {
  const base = join(root, "node_modules", ".cache", "kamski", "images");
  if (!existsSync(base)) {
    return [];
  }
  const entries = await readdir(base);
  return entries;
}

describe("generateImages cache placement", () => {
  it("creates a cache for a custom transformer when node_modules exists", async () => {
    const root = await makeImageApp({
      "fake-transformer.ts": FAKE_TRANSFORMER,
      "images/hero.png": "100x50",
    });
    await mkdir(join(root, "node_modules"), { recursive: true });
    const config = resolveConfig({ images: { transformer: "fake-transformer.ts" } });
    await runGenerate(root, config);
    expect(existsSync(join(root, "node_modules", ".cache", "kamski", "images"))).toBe(true);
    expect(await cacheEntries(root)).toHaveLength(1);
  });

  it("does not create cache directories when the app has no node_modules", async () => {
    const root = await makeCacheApp(false);
    await runGenerate(root, resolveConfig({ images: { widths: [4] } }));
    expect(existsSync(join(root, "node_modules"))).toBe(false);
    expect(existsSync(join(root, ".cache"))).toBe(false);
  });

  it("keys cache entries by the full width list", async () => {
    const root = await makeCacheApp(true);
    await runGenerate(root, resolveConfig({ images: { widths: [1, 23] } }));
    await runGenerate(root, resolveConfig({ images: { widths: [12, 3] } }));
    expect(await cacheEntries(root)).toHaveLength(2);
  });
});

describe("generateImages cache restore", () => {
  it("restores the staged variants including the source-size variant from the cache", async () => {
    const root = await makeCacheApp(true);
    const config = resolveConfig({ images: { widths: [4] } });
    const first = await runGenerate(root, config);
    const firstSourceSize = await readFile(join(root, ".kamski", "internal", "images", "hero.png"));
    await rm(join(root, ".kamski"), { force: true, recursive: true });
    const second = await runGenerate(root, config);
    expect(second.files).toEqual(first.files);
    expect(second.files).toContain("images/hero-4w.webp");
    expect(second.files).toContain("images/hero.png");
    expect(existsSync(join(root, ".kamski", "internal", "images", "hero-4w.webp"))).toBe(true);
    const secondSourceSize = await readFile(
      join(root, ".kamski", "internal", "images", "hero.png"),
    );
    expect(secondSourceSize).toEqual(firstSourceSize);
  });

  it("regenerates when a cached variant file was deleted", async () => {
    const root = await makeCacheApp(true);
    const config = resolveConfig({ images: { widths: [4] } });
    await runGenerate(root, config);
    const entries = await cacheEntries(root);
    const entryDir = join(root, "node_modules", ".cache", "kamski", "images", entries[0] ?? "");
    await rm(join(entryDir, "images", "hero-4w.webp"));
    await rm(join(root, ".kamski"), { force: true, recursive: true });
    await runGenerate(root, config);
    expect(existsSync(join(root, ".kamski", "internal", "images", "hero-4w.webp"))).toBe(true);
  });
});
