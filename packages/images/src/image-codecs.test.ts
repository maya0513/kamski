import { describe, expect, it } from "vite-plus/test";
import {
  defaultImageTransformer,
  imageFormatFromPath,
  importCodecModule,
  readCodecWasm,
} from "./codecs.ts";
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

function SentinelImageData(
  this: { colorSpace: string; data: Uint8ClampedArray; height: number; width: number },
  ...args: [data: Uint8ClampedArray, width: number, height: number]
): void {
  const [data, width, height] = args;
  Object.assign(this, { colorSpace: "srgb", data, height, width });
}

describe("imageFormatFromPath", () => {
  it("maps extensions to formats, case-insensitively", () => {
    expect(imageFormatFromPath("hero.png")).toBe("png");
    expect(imageFormatFromPath("PHOTO.JPG")).toBe("jpeg");
    expect(imageFormatFromPath("blog/photo.jpeg")).toBe("jpeg");
    expect(imageFormatFromPath("hero.webp")).toBe("webp");
    expect(imageFormatFromPath("hero.avif")).toBe("avif");
  });

  it("returns null for unsupported or missing extensions", () => {
    expect(imageFormatFromPath("notes.txt")).toBeNull();
    expect(imageFormatFromPath("hero.gif")).toBeNull();
    expect(imageFormatFromPath("noextension")).toBeNull();
  });
});

describe("defaultImageTransformer (WASM codecs)", () => {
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

  it("resizes while keeping the aspect ratio, and reuses the loaded resizer", async () => {
    const source = solidImage(8, 4);
    const resized = await defaultImageTransformer.resize(source, 4);
    expect(resized.width).toBe(4);
    expect(resized.height).toBe(2);
    expect(resized.data).toHaveLength(4 * 2 * 4);
    const again = await defaultImageTransformer.resize(source, 2);
    expect(again.width).toBe(2);
    expect(again.height).toBe(1);
  });

  it("installs a minimal ImageData shim when the global is missing", async () => {
    const before = (globalThis as { ImageData?: unknown }).ImageData;
    expect(typeof before).toBe("function");
    const ImageDataCtor = before as new (
      data: Uint8ClampedArray,
      width: number,
      height: number,
    ) => { data: Uint8ClampedArray; width: number; height: number; colorSpace: string };
    const valid = new ImageDataCtor(new Uint8ClampedArray(4), 1, 1);
    expect(valid.width).toBe(1);
    expect(valid.colorSpace).toBe("srgb");
    expect(() => new ImageDataCtor(new Uint8ClampedArray(3), 1, 1)).toThrow(RangeError);
    await defaultImageTransformer.encode(solidImage(1, 1), "png", 80);
    expect((globalThis as { ImageData?: unknown }).ImageData).toBe(before);
    const holder = globalThis as { ImageData?: unknown };
    holder.ImageData = SentinelImageData;
    await defaultImageTransformer.encode(solidImage(1, 1), "png", 80);
    expect(holder.ImageData).toBe(SentinelImageData);
    holder.ImageData = before;
    holder.ImageData = undefined;
    const encoded = await defaultImageTransformer.encode(solidImage(1, 1), "png", 80);
    expect(typeof holder.ImageData).toBe("function");
    holder.ImageData = undefined;
    await defaultImageTransformer.decode(encoded, "png");
    expect(typeof holder.ImageData).toBe("function");
    holder.ImageData = undefined;
    await defaultImageTransformer.resize(solidImage(2, 2), 1);
    expect(typeof holder.ImageData).toBe("function");
  });
});

describe("codec loading failures", () => {
  it("reports a missing optional dependency with guidance", async () => {
    await expect(readCodecWasm("@jsquash/does-not-exist", "x.wasm")).rejects.toThrow(
      "the default image transformer requires the optional dependency @jsquash/does-not-exist",
    );
    await expect(
      importCodecModule("./no-such-module.js", "@jsquash/does-not-exist"),
    ).rejects.toThrow(
      "the default image transformer requires the optional dependency @jsquash/does-not-exist",
    );
  });

  it("reads a real codec wasm through the package layout", async () => {
    const bytes = await readCodecWasm("@jsquash/png", "codec/pkg/squoosh_png_bg.wasm");
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes[0]).toBe(0);
    expect(bytes[1]).toBe(97);
    expect(bytes[2]).toBe(115);
    expect(bytes[3]).toBe(109);
  });
});

describe("defaultImageTransformer AVIF", () => {
  it("round-trips AVIF with matching dimensions", async () => {
    const source = solidImage(8, 6);
    const encoded = await defaultImageTransformer.encode(source, "avif", 80);
    expect(new TextDecoder().decode(encoded.slice(4, 12))).toContain("ftyp");
    const decoded = await defaultImageTransformer.decode(encoded, "avif");
    expect(decoded.width).toBe(8);
    expect(decoded.height).toBe(6);
  });
});
