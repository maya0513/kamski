import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { isTransformer, loadImageTransformer } from "./build/image-transformer.ts";
import { makeImageApp } from "./image.test-helpers.ts";

const fn = (): null => null;

function marked(marker: string): string {
  return `{ marker: ${JSON.stringify(marker)}, decode() {}, encode() {}, resize() {} }`;
}

async function loadModule(source: string, label = "declared-transformer"): Promise<unknown> {
  const root = await makeImageApp({ "transformer.mjs": source });
  return loadImageTransformer(join(root, "transformer.mjs"), label);
}

function markerOf(loaded: unknown): string {
  return (loaded as { marker: string }).marker;
}

describe("isTransformer", () => {
  it("accepts an object with decode, resize, and encode functions", () => {
    expect(isTransformer({ decode: fn, encode: fn, resize: fn })).toBe(true);
    expect(isTransformer({ decode: fn, encode: fn, extra: 1, resize: fn })).toBe(true);
  });

  it("rejects values that are not objects", () => {
    for (const value of [null, undefined, "transformer", 42, true, []]) {
      expect(isTransformer(value)).toBe(false);
    }
  });

  it("rejects objects missing a required function", () => {
    expect(isTransformer({})).toBe(false);
    expect(isTransformer({ encode: fn, resize: fn })).toBe(false);
    expect(isTransformer({ decode: fn, encode: fn })).toBe(false);
    expect(isTransformer({ decode: fn, resize: fn })).toBe(false);
  });

  it("rejects objects whose required members are not functions", () => {
    expect(isTransformer({ decode: 1, encode: fn, resize: fn })).toBe(false);
    expect(isTransformer({ decode: fn, encode: fn, resize: "resize" })).toBe(false);
    expect(isTransformer({ decode: fn, encode: null, resize: fn })).toBe(false);
    expect(isTransformer({ decode: 1, encode: 2, resize: 3 })).toBe(false);
  });
});

describe("loadImageTransformer", () => {
  it("loads the transformer named export", async () => {
    const loaded = await loadModule(`export const transformer = ${marked("named")};\n`);
    expect(markerOf(loaded)).toBe("named");
  });

  it("loads the default export when there is no named export", async () => {
    const loaded = await loadModule(`export default ${marked("default")};\n`);
    expect(markerOf(loaded)).toBe("default");
  });

  it("prefers the named export over the default export", async () => {
    const loaded = await loadModule(
      `export const transformer = ${marked("named")};\nexport default ${marked("default")};\n`,
    );
    expect(markerOf(loaded)).toBe("named");
  });

  it("falls back to the default export when the named export is null", async () => {
    const loaded = await loadModule(
      `export const transformer = null;\nexport default ${marked("default")};\n`,
    );
    expect(markerOf(loaded)).toBe("default");
  });

  it("does not fall back to the default export when the named export is invalid", async () => {
    const failure = await loadModule(
      `export const transformer = { decode: 1 };\nexport default ${marked("default")};\n`,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(TypeError);
    expect((failure as Error).message).toBe(
      'images.transformer module declared-transformer must export a transformer (a "transformer" named export or a default export) with decode/resize/encode functions',
    );
  });

  it("rejects modules without a transformer export", async () => {
    await expect(loadModule("export const other = 1;\n")).rejects.toThrow(
      "images.transformer module declared-transformer must export a transformer",
    );
    await expect(
      loadModule("export const transformer = { decode: async () => null };\n"),
    ).rejects.toThrow("with decode/resize/encode functions");
    await expect(loadModule('export const transformer = "nope";\n')).rejects.toThrow(
      "must export a transformer",
    );
  });

  it("names the label and keeps the cause when the module fails to load", async () => {
    const failure = await loadModule('throw new Error("transformer exploded");\n').then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      "images.transformer module declared-transformer failed to load: transformer exploded",
    );
    expect((failure as Error).cause).toBeInstanceOf(Error);
    expect(((failure as Error).cause as Error).message).toBe("transformer exploded");
  });

  it("names the label and keeps the cause when the module file is missing", async () => {
    const root = await makeImageApp({ "other.mjs": "export const other = 1;\n" });
    const failure = await loadImageTransformer(
      join(root, "missing.mjs"),
      "declared-transformer",
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(
      "images.transformer module declared-transformer failed to load:",
    );
    expect((failure as Error).cause).toBeInstanceOf(Error);
  });
});
