import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { transformer } from "../lib/image-transformer.ts";

describe("declared image transformer", () => {
  it("resizes by averaging each source box", async () => {
    const image = {
      data: new Uint8ClampedArray([
        0, 10, 20, 255, 100, 110, 120, 255, 200, 210, 220, 255, 255, 255, 255, 255,
      ]),
      height: 2,
      width: 2,
    };
    const resized = await transformer.resize(image, 1);
    expect(resized.width).toBe(1);
    expect(resized.height).toBe(1);
    expect([...resized.data]).toEqual([139, 146, 154, 255]);
    const wide = await transformer.resize({ ...image, height: 1 }, 4);
    expect(wide.width).toBe(4);
    expect(wide.height).toBe(2);
  });

  it("rejects a target width that is not a positive integer", async () => {
    const image = { data: new Uint8ClampedArray(4), height: 1, width: 1 };
    await expect(transformer.resize(image, 0)).rejects.toThrow(
      "resize targetWidth must be a positive integer",
    );
    await expect(transformer.resize(image, 1.5)).rejects.toThrow("images.widths");
  });

  it("decodes and encodes through the default codecs", async () => {
    const png = await readFile(join(import.meta.dirname, "..", "images", "harbor-dawn.png"));
    const decoded = await transformer.decode(new Uint8Array(png), "png");
    expect(decoded.width).toBeGreaterThan(320);
    const resized = await transformer.resize(decoded, 320);
    expect(resized.width).toBe(320);
    const encoded = await transformer.encode(resized, "jpeg", 80);
    expect([...encoded.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });
});
