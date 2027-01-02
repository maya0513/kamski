import { describe, expect, it } from "vite-plus/test";
import { cropImage } from "./crop.ts";
import type { DecodedImage } from "./types.ts";

function gradient(width: number, height: number): DecodedImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      data[at] = x;
      data[at + 1] = y;
      data[at + 3] = 255;
    }
  }
  return { data, height, width };
}

describe("cropImage", () => {
  it("crops to the target aspect around the center by default", () => {
    const cropped = cropImage(gradient(8, 4), { height: 4, width: 4 });
    expect(cropped.width).toBe(4);
    expect(cropped.height).toBe(4);
    expect(cropped.data[0]).toBe(2);
  });

  it("honors keyword and percentage positions", () => {
    expect(cropImage(gradient(8, 4), { height: 4, position: "left", width: 4 }).data[0]).toBe(0);
    expect(cropImage(gradient(8, 4), { height: 4, position: "right", width: 4 }).data[0]).toBe(4);
    expect(cropImage(gradient(8, 4), { height: 4, position: "100% 0%", width: 4 }).data[0]).toBe(4);
    expect(cropImage(gradient(4, 8), { height: 4, position: "bottom", width: 4 }).data[1]).toBe(4);
    expect(cropImage(gradient(4, 8), { height: 4, position: "top left", width: 4 }).data[1]).toBe(
      0,
    );
  });

  it("reads position whitespace, keywords, and invalid tokens exactly", () => {
    expect(cropImage(gradient(8, 4), { height: 4, position: " left ", width: 4 }).data[0]).toBe(0);
    expect(cropImage(gradient(8, 4), { height: 4, position: "100%  0%", width: 4 }).data[0]).toBe(
      4,
    );
    expect(
      cropImage(gradient(8, 4), { height: 4, position: "100% 0% 50%", width: 4 }).data[0],
    ).toBe(2);
    expect(
      cropImage(gradient(8, 4), { height: 4, position: "left center", width: 4 }).data[0],
    ).toBe(0);
    expect(cropImage(gradient(8, 4), { height: 4, position: "left bogus", width: 4 }).data[0]).toBe(
      2,
    );
    expect(cropImage(gradient(4, 8), { height: 4, position: "center", width: 4 }).data[1]).toBe(2);
    expect(cropImage(gradient(4, 8), { height: 4, position: "bogus", width: 4 }).data[1]).toBe(2);
  });

  it("crops to a non-square aspect and keeps an exact aspect whole", () => {
    const wide = cropImage(gradient(8, 4), { height: 4, width: 6 });
    expect([wide.width, wide.height, wide.data[0]]).toEqual([6, 4, 1]);
    const tall = cropImage(gradient(4, 8), { height: 6, width: 4 });
    expect([tall.width, tall.height, tall.data[1]]).toEqual([4, 6, 1]);
    const exact = cropImage(gradient(8, 4), { height: 2, width: 4 });
    expect([exact.width, exact.height, exact.data[0], exact.data[1]]).toEqual([8, 4, 0, 0]);
  });

  it("rejects a non-positive target", () => {
    expect(() => cropImage(gradient(4, 4), { height: 0, width: 4 })).toThrow(
      "crop target must be positive integers: received 4x0",
    );
    expect(() => cropImage(gradient(4, 4), { height: 4, width: 0 })).toThrow("received 0x4");
    expect(() => cropImage(gradient(4, 4), { height: 4, width: -1 })).toThrow("received -1x4");
    expect(() => cropImage(gradient(4, 4), { height: -1, width: 4 })).toThrow("received 4x-1");
    expect(() => cropImage(gradient(4, 4), { height: 4, width: 1.5 })).toThrow("received 1.5x4");
    expect(() => cropImage(gradient(4, 4), { height: 1.5, width: 4 })).toThrow("received 4x1.5");
  });

  it("centers vertically and reads percentage positions exactly", () => {
    expect(cropImage(gradient(4, 8), { height: 4, width: 4 }).data[1]).toBe(2);
    expect(cropImage(gradient(8, 4), { height: 4, position: "150% 0%", width: 4 }).data[0]).toBe(4);
    expect(cropImage(gradient(4, 8), { height: 4, position: "0% 150%", width: 4 }).data[1]).toBe(4);
    expect(
      cropImage(gradient(100, 4), { height: 4, position: "12.55% 0%", width: 4 }).data[0],
    ).toBe(12);
    expect(
      cropImage(gradient(4, 100), { height: 4, position: "0% 12.55%", width: 4 }).data[1],
    ).toBe(12);
    const malformed = ["x100% 0%", "100% 0%x", "1.a% 0%", "100% 1.a%", "1000% 0%"] as const;
    for (const position of malformed) {
      expect(
        cropImage(gradient(8, 4), {
          height: 4,
          position,
          width: 4,
        }).data[0],
      ).toBe(position === "1000% 0%" ? 4 : 2);
    }
  });

  it("scales the crop height and copies rows in order", () => {
    const wide = cropImage(gradient(8, 4), { height: 2, width: 4 });
    expect(wide.width).toBe(8);
    expect(wide.height).toBe(4);
    const bottom = cropImage(gradient(4, 8), { height: 4, position: "bottom", width: 4 });
    expect([bottom.data[1], bottom.data[17], bottom.data[33], bottom.data[49]]).toEqual([
      4, 5, 6, 7,
    ]);
  });
});

describe("cropImage source validation", () => {
  it("rejects a source whose bytes do not match its dimensions", () => {
    const short = { data: new Uint8ClampedArray(4), height: 4, width: 4 };
    expect(() => cropImage(short, { height: 1, width: 1 })).toThrow(
      "crop source image must carry width * height * 4 RGBA bytes: received 4x4 with 4 bytes",
    );
    const long = { data: new Uint8ClampedArray(4 * 4 * 4 + 4), height: 4, width: 4 };
    expect(() => cropImage(long, { height: 1, width: 1 })).toThrow("received 4x4 with 68 bytes");
    const zero = { data: new Uint8ClampedArray(0), height: 0, width: 4 };
    expect(() => cropImage(zero, { height: 1, width: 1 })).toThrow("received 4x0 with 0 bytes");
    const fractional = { data: new Uint8ClampedArray(24), height: 2, width: 1.5 };
    expect(() => cropImage(fractional, { height: 1, width: 1 })).toThrow("received 1.5x2");
    const wrongType = {
      data: new Uint8Array(16) as unknown as Uint8ClampedArray,
      height: 2,
      width: 2,
    };
    expect(() => cropImage(wrongType, { height: 1, width: 1 })).toThrow("RGBA bytes");
  });
});
