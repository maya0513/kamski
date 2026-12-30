import { describe, expect, it, vi } from "vitest";

const transformImage = vi.hoisted(() => vi.fn());

vi.mock("@kamski-js/images", () => ({ transformImage }));

import { makeThumbnail } from "../server/thumbnails.ts";

describe("makeThumbnail fallback", () => {
  it("falls back to the SVG card for undecodable photo bytes", async () => {
    transformImage.mockRejectedValueOnce(new Error("Input buffer contains unsupported image format"));
    await expect(makeThumbnail(new Uint8Array([1]), "png", 320)).resolves.toBeNull();
  });

  it("surfaces a missing sharp instead of silently serving the SVG card", async () => {
    transformImage.mockRejectedValueOnce(
      new Error(
        "kamski images: the default image transformer requires the optional dependency sharp: install it",
      ),
    );
    await expect(makeThumbnail(new Uint8Array([1]), "png", 320)).rejects.toThrow(
      "requires the optional dependency sharp",
    );
  });
});
