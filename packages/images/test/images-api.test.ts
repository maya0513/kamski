import { describe, expect, it } from "vite-plus/test";
import {
  defaultImageTransformer,
  imageContentType,
  transformImage,
  type DecodedImage,
  type ImageTransformer,
} from "../src/index.ts";

function fakeTransformer(calls: string[]): ImageTransformer {
  return {
    decode: async (data, format) => {
      calls.push(`decode:${format}:${data.length}`);
      return { data: new Uint8ClampedArray(4), height: 50, width: 100 };
    },
    encode: async (image: DecodedImage, format, quality) => {
      calls.push(`encode:${format}:${quality}:${image.width}`);
      return new Uint8Array([9, 9]);
    },
    resize: async (image, targetWidth) => {
      calls.push(`resize:${targetWidth}`);
      return { ...image, height: 25, width: targetWidth };
    },
  };
}

describe("transformImage", () => {
  it("decodes, resizes, and encodes with the given transformer", async () => {
    const calls: string[] = [];
    const out = await transformImage(new Uint8Array([1, 2, 3]), {
      from: "png",
      quality: 70,
      to: "webp",
      transformer: fakeTransformer(calls),
      width: 50,
    });
    expect([...out]).toEqual([9, 9]);
    expect(calls).toEqual(["decode:png:3", "resize:50", "encode:webp:70:50"]);
  });

  it("keeps the source format and size by default", async () => {
    const calls: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "jpeg",
      transformer: fakeTransformer(calls),
    });
    expect(calls).toEqual(["decode:jpeg:1", "encode:jpeg:80:100"]);
  });

  it("does not upscale past the decoded width", async () => {
    const calls: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      transformer: fakeTransformer(calls),
      width: 200,
    });
    expect(calls).toEqual(["decode:png:1", "encode:png:80:100"]);
  });

  it("transforms with the default transformer when none is given", async () => {
    const source = { data: new Uint8ClampedArray(4 * 4 * 4).fill(200), height: 4, width: 4 };
    const png = await defaultImageTransformer.encode(source, "png", 80);
    const out = await transformImage(png, { from: "png", to: "webp", width: 2 });
    const decoded = await defaultImageTransformer.decode(out, "webp");
    expect(decoded.width).toBe(2);
  });

  it("crops to the declared aspect and position before resizing", async () => {
    const calls: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      height: 25,
      position: "top",
      transformer: fakeTransformer(calls),
      width: 50,
    });
    expect(calls).toEqual(["decode:png:1", "resize:50", "encode:png:80:50"]);
    const centered: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      height: 25,
      transformer: fakeTransformer(centered),
      width: 50,
    });
    expect(centered).toEqual(["decode:png:1", "resize:50", "encode:png:80:50"]);
  });

  it("exposes the default transformer for runtime use", () => {
    expect(typeof defaultImageTransformer.decode).toBe("function");
    expect(typeof defaultImageTransformer.resize).toBe("function");
    expect(typeof defaultImageTransformer.encode).toBe("function");
  });
});

describe("imageContentType", () => {
  it("names each format", () => {
    expect(imageContentType("png")).toBe("image/png");
    expect(imageContentType("jpeg")).toBe("image/jpeg");
    expect(imageContentType("webp")).toBe("image/webp");
    expect(imageContentType("avif")).toBe("image/avif");
  });
});
