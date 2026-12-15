import { describe, expect, it } from "vite-plus/test";
import { cropImage } from "../src/crop.ts";
import type { DecodedImage } from "../src/types.ts";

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

  it("rejects a non-positive target", () => {
    expect(() => cropImage(gradient(4, 4), { height: 0, width: 4 })).toThrow(
      "crop target must be positive integers: received 4x0",
    );
  });
});
