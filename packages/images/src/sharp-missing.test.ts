import { describe, expect, it, vi } from "vite-plus/test";
import { defaultImageTransformer } from "./codecs.ts";

vi.mock("sharp", () => {
  throw new Error("Cannot find package 'sharp'");
});

describe("defaultImageTransformer without sharp", () => {
  it("reports the missing optional dependency with guidance", async () => {
    await expect(
      defaultImageTransformer.encode(
        { data: new Uint8ClampedArray(4), height: 1, width: 1 },
        "png",
        80,
      ),
    ).rejects.toThrow(
      "the default image transformer requires the optional dependency sharp: install it, or configure images.transformer with your own transformer",
    );
    await expect(defaultImageTransformer.decode(new Uint8Array([1]), "png")).rejects.toThrow(
      "requires the optional dependency sharp",
    );
  });
});
