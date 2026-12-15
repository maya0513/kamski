import { describe, expect, it } from "vite-plus/test";
import { mediaEssence } from "../src/media-type.ts";

describe("mediaEssence", () => {
  it("extracts the essence of a content type", () => {
    expect(mediaEssence("application/json")).toBe("application/json");
    expect(mediaEssence(null)).toBe("");
    expect(mediaEssence("Text/HTML; charset=utf-8")).toBe("text/html");
    expect(mediaEssence("image/png")).toBe("image/png");
  });
});
