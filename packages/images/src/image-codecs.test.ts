import sharp from "sharp";
import { describe, expect, it } from "vite-plus/test";
import { defaultImageTransformer, imageFormatFromPath } from "./codecs.ts";
import type { DecodedImage } from "./types.ts";

function solidImage(width: number, height: number): DecodedImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 200;
    data[i + 1] = 100;
    data[i + 2] = 50;
    data[i + 3] = 255;
  }
  return { data, height, width };
}

describe("imageFormatFromPath", () => {
  it("maps extensions to formats, case-insensitively", () => {
    expect(imageFormatFromPath("hero.png")).toBe("png");
    expect(imageFormatFromPath("a.png")).toBe("png");
    expect(imageFormatFromPath("PHOTO.JPG")).toBe("jpeg");
    expect(imageFormatFromPath("blog/photo.jpeg")).toBe("jpeg");
    expect(imageFormatFromPath("hero.webp")).toBe("webp");
    expect(imageFormatFromPath("hero.avif")).toBe("avif");
  });

  it("returns null for unsupported or missing extensions", () => {
    expect(imageFormatFromPath("notes.txt")).toBeNull();
    expect(imageFormatFromPath("hero.gif")).toBeNull();
    expect(imageFormatFromPath("noextension")).toBeNull();
    expect(imageFormatFromPath("png")).toBeNull();
  });
});

describe("defaultImageTransformer (sharp)", () => {
  it("round-trips PNG losslessly", async () => {
    const source = solidImage(4, 3);
    const encoded = await defaultImageTransformer.encode(source, "png", 80);
    expect(encoded).toBeInstanceOf(Uint8Array);
    expect(encoded[0]).toBe(137);
    expect(encoded[1]).toBe(80);
    expect(encoded[2]).toBe(78);
    expect(encoded[3]).toBe(71);
    const decoded = await defaultImageTransformer.decode(encoded, "png");
    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(3);
    expect(decoded.data).toEqual(source.data);
  });

  it("round-trips JPEG and WebP with matching dimensions", async () => {
    const source = solidImage(6, 4);
    const jpeg = await defaultImageTransformer.encode(source, "jpeg", 90);
    expect(jpeg[0]).toBe(255);
    expect(jpeg[1]).toBe(216);
    const decodedJpeg = await defaultImageTransformer.decode(jpeg, "jpeg");
    expect(decodedJpeg.width).toBe(6);
    expect(decodedJpeg.height).toBe(4);
    expect(decodedJpeg.data).toHaveLength(6 * 4 * 4);
    const webp = await defaultImageTransformer.encode(source, "webp", 80);
    expect(new TextDecoder().decode(webp.slice(0, 4))).toBe("RIFF");
    const decodedWebp = await defaultImageTransformer.decode(webp, "webp");
    expect(decodedWebp.width).toBe(6);
    expect(decodedWebp.height).toBe(4);
  });

  it("round-trips AVIF with matching dimensions", async () => {
    const source = solidImage(8, 6);
    const encoded = await defaultImageTransformer.encode(source, "avif", 80);
    expect(new TextDecoder().decode(encoded.slice(4, 12))).toContain("ftyp");
    const decoded = await defaultImageTransformer.decode(encoded, "avif");
    expect(decoded.width).toBe(8);
    expect(decoded.height).toBe(6);
  });

  it("resizes while keeping the aspect ratio", async () => {
    const source = solidImage(8, 4);
    const resized = await defaultImageTransformer.resize(source, 4);
    expect(resized.width).toBe(4);
    expect(resized.height).toBe(2);
    expect(resized.data).toHaveLength(4 * 2 * 4);
    const again = await defaultImageTransformer.resize(source, 2);
    expect(again.width).toBe(2);
    expect(again.height).toBe(1);
  });

  it("applies EXIF orientation when decoding", async () => {
    const labels = "ABCDEFGH";
    const values = labels.split("").map((_, index) => 10 + index * 30);
    const source: DecodedImage = { data: new Uint8ClampedArray(4 * 2 * 4), height: 2, width: 4 };
    for (const [index, value] of values.entries()) {
      source.data[index * 4] = value;
      source.data[index * 4 + 1] = value;
      source.data[index * 4 + 2] = value;
      source.data[index * 4 + 3] = 255;
    }
    const expected: Record<number, string[]> = {
      1: ["ABCD", "EFGH"],
      2: ["DCBA", "HGFE"],
      3: ["HGFE", "DCBA"],
      4: ["EFGH", "ABCD"],
      5: ["AE", "BF", "CG", "DH"],
      6: ["EA", "FB", "GC", "HD"],
      7: ["HD", "GC", "FB", "EA"],
      8: ["DH", "CG", "BF", "AE"],
    };
    const buf = Buffer.from(source.data.buffer, source.data.byteOffset, source.data.byteLength);
    const raw = { raw: { channels: 4 as const, height: source.height, width: source.width } };
    const decodedAll = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7, 8].map(async (orientation) => {
        const png = await sharp(buf, raw).png().withMetadata({ orientation }).toBuffer();
        return defaultImageTransformer.decode(new Uint8Array(png), "png");
      }),
    );
    for (const [index, decoded] of decodedAll.entries()) {
      const rows: string[] = [];
      for (let y = 0; y < decoded.height; y += 1) {
        let row = "";
        for (let x = 0; x < decoded.width; x += 1) {
          row += labels[values.indexOf(decoded.data[(y * decoded.width + x) * 4] ?? -1)];
        }
        rows.push(row);
      }
      expect(rows).toEqual(expected[index + 1]);
    }
    const jpeg = await sharp(buf, raw)
      .jpeg({ chromaSubsampling: "4:4:4", quality: 100 })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const decodedJpeg = await defaultImageTransformer.decode(new Uint8Array(jpeg), "jpeg");
    expect(decodedJpeg.width).toBe(2);
    expect(decodedJpeg.height).toBe(4);
    let nearest = "";
    for (let index = 0; index < 8; index += 1) {
      const value = decodedJpeg.data[index * 4] ?? -1;
      let best = 0;
      for (const [i, candidate] of values.entries()) {
        if (Math.abs(candidate - value) < Math.abs((values[best] ?? 0) - value)) {
          best = i;
        }
      }
      nearest += labels[best];
    }
    expect(nearest).toBe("EAFBGCHD");
  });

  it("encodes with the declared encoder options", async () => {
    const source = solidImage(16, 12);
    for (let i = 0; i < source.data.length; i += 4) {
      source.data[i] = (i * 37) % 256;
      source.data[i + 1] = (i * 91) % 256;
      source.data[i + 2] = (i * 53) % 256;
    }
    const raw = {
      raw: { channels: 4 as const, height: source.height, width: source.width },
    };
    const buf = Buffer.from(source.data.buffer, source.data.byteOffset, source.data.byteLength);
    expect(await defaultImageTransformer.encode(source, "avif", 80)).toEqual(
      new Uint8Array(
        await sharp(buf, raw)
          .avif({ chromaSubsampling: "4:2:0", effort: 2, quality: 80 })
          .toBuffer(),
      ),
    );
    expect(await defaultImageTransformer.encode(source, "jpeg", 80)).toEqual(
      new Uint8Array(
        await sharp(buf, raw).removeAlpha().jpeg({ mozjpeg: true, quality: 80 }).toBuffer(),
      ),
    );
    expect(await defaultImageTransformer.encode(source, "webp", 35)).toEqual(
      new Uint8Array(await sharp(buf, raw).webp({ effort: 4, quality: 35 }).toBuffer()),
    );
  });

  it("rejects data that is not the declared format", async () => {
    const png = await defaultImageTransformer.encode(solidImage(2, 2), "png", 80);
    await expect(defaultImageTransformer.decode(png, "jpeg")).rejects.toThrow(
      "image data is png, not the declared jpeg",
    );
    await expect(
      defaultImageTransformer.decode(new Uint8Array([1, 2, 3]), "png"),
    ).rejects.toThrow();
  });
});
