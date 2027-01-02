import { describe, expect, it } from "vite-plus/test";
import {
  defaultImageTransformer,
  imageContentType,
  transformImage,
  type DecodedImage,
  type ImageTransformer,
} from "./index.ts";

function fakeTransformer(calls: string[]): ImageTransformer {
  return {
    decode: async (data, format) => {
      calls.push(`decode:${format}:${data.length}`);
      const pixels = new Uint8ClampedArray(100 * 50 * 4);
      for (let y = 0; y < 50; y += 1) {
        for (let x = 0; x < 100; x += 1) {
          const at = (y * 100 + x) * 4;
          pixels[at] = x;
          pixels[at + 1] = y;
        }
      }
      return { data: pixels, height: 50, width: 100 };
    },
    encode: async (image: DecodedImage, format, quality) => {
      calls.push(`encode:${format}:${quality}:${image.width}:${image.data[0]}:${image.data[1]}`);
      return new Uint8Array([9, 9]);
    },
    resize: async (image, targetWidth) => {
      calls.push(`resize:${targetWidth}`);
      return {
        data: image.data.slice(0, targetWidth * 25 * 4),
        height: 25,
        width: targetWidth,
      };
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
    expect(calls).toEqual(["decode:png:3", "resize:50", "encode:webp:70:50:0:0"]);
  });

  it("keeps the source format and size by default", async () => {
    const calls: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "jpeg",
      transformer: fakeTransformer(calls),
    });
    expect(calls).toEqual(["decode:jpeg:1", "encode:jpeg:80:100:0:0"]);
  });

  it("does not upscale past the decoded width", async () => {
    const calls: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      transformer: fakeTransformer(calls),
      width: 200,
    });
    expect(calls).toEqual(["decode:png:1", "encode:png:80:100:0:0"]);
  });

  it("does not resize when the width already matches", async () => {
    const calls: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      transformer: fakeTransformer(calls),
      width: 100,
    });
    expect(calls).toEqual(["decode:png:1", "encode:png:80:100:0:0"]);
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
    expect(calls).toEqual(["decode:png:1", "resize:50", "encode:png:80:50:0:0"]);
    const bottom: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      height: 50,
      position: "bottom right",
      transformer: fakeTransformer(bottom),
      width: 50,
    });
    expect(bottom).toEqual(["decode:png:1", "encode:png:80:50:50:0"]);
    const centered: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      height: 50,
      transformer: fakeTransformer(centered),
      width: 50,
    });
    expect(centered).toEqual(["decode:png:1", "encode:png:80:50:25:0"]);
  });

  it("accepts the quality boundaries and rejects values outside them", async () => {
    const lowest: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      quality: 1,
      transformer: fakeTransformer(lowest),
    });
    expect(lowest).toEqual(["decode:png:1", "encode:png:1:100:0:0"]);
    const highest: string[] = [];
    await transformImage(new Uint8Array([1]), {
      from: "png",
      quality: 100,
      transformer: fakeTransformer(highest),
    });
    expect(highest).toEqual(["decode:png:1", "encode:png:100:100:0:0"]);
    await expect(
      transformImage(new Uint8Array([1]), {
        from: "png",
        quality: 0,
        transformer: fakeTransformer([]),
      }),
    ).rejects.toThrow("quality must be an integer between 1 and 100");
    await expect(
      transformImage(new Uint8Array([1]), {
        from: "png",
        quality: 80.5,
        transformer: fakeTransformer([]),
      }),
    ).rejects.toThrow("quality must be an integer between 1 and 100");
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

function brokenTransformer(decoded: DecodedImage, resized?: DecodedImage) {
  const calls: string[] = [];
  const transformer: ImageTransformer = {
    decode: async () => decoded,
    encode: async () => {
      calls.push("encode");
      return new Uint8Array([1]);
    },
    resize: async () => resized ?? decoded,
  };
  return { calls, transformer };
}

describe("transformImage transformer validation", () => {
  it("rejects a decoded image whose bytes do not match its dimensions", async () => {
    const { calls, transformer } = brokenTransformer({
      data: new Uint8ClampedArray(4),
      height: 10,
      width: 10,
    });
    await expect(transformImage(new Uint8Array([1]), { from: "png", transformer })).rejects.toThrow(
      "decoded image must carry width * height * 4 RGBA bytes",
    );
    expect(calls).toEqual([]);
  });

  it("rejects a resized image whose bytes do not match its dimensions", async () => {
    const decoded = { data: new Uint8ClampedArray(10 * 10 * 4), height: 10, width: 10 };
    const { calls, transformer } = brokenTransformer(decoded, {
      data: new Uint8ClampedArray(4),
      height: 5,
      width: 5,
    });
    await expect(
      transformImage(new Uint8Array([1]), { from: "png", transformer, width: 5 }),
    ).rejects.toThrow("resized image must carry width * height * 4 RGBA bytes");
    expect(calls).toEqual([]);
  });
});
