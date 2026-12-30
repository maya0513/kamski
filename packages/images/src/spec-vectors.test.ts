import { describe, expect, it } from "vite-plus/test";
import { cropImage } from "./crop.ts";
import { transformImage, type ImageTransformer } from "./index.ts";

const transformer: ImageTransformer = {
  decode: async () => ({ data: new Uint8ClampedArray(4 * 4 * 4), height: 4, width: 4 }),
  encode: async () => new Uint8Array([1]),
  resize: async (image, width) => ({ ...image, width }),
};

describe("image transform declaration vectors", () => {
  it("rejects a non-positive width", async () => {
    await expect(
      transformImage(new Uint8Array([1]), { from: "png", transformer, width: 0 }),
    ).rejects.toThrow("width must be a positive integer");
    await expect(
      transformImage(new Uint8Array([1]), { from: "png", transformer, width: -1 }),
    ).rejects.toThrow("width must be a positive integer: received -1");
  });

  it("rejects a quality outside 1 to 100", async () => {
    await expect(
      transformImage(new Uint8Array([1]), { from: "png", quality: 101, transformer }),
    ).rejects.toThrow("quality must be an integer between 1 and 100");
  });

  it("rejects a height without a width", async () => {
    await expect(
      transformImage(new Uint8Array([1]), { from: "png", height: 2, transformer }),
    ).rejects.toThrow("height requires a width");
  });
});

describe("crop position vectors", () => {
  it("accepts the center keyword", () => {
    const image = { data: new Uint8ClampedArray(8 * 4 * 4), height: 4, width: 8 };
    expect(cropImage(image, { height: 4, position: "center", width: 4 }).width).toBe(4);
  });
});
