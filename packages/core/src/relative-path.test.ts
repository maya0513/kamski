import { describe, expect, it } from "vite-plus/test";
import { normalizeRelativePath } from "./relative-path.ts";

describe("normalizeRelativePath", () => {
  it("normalizes separators and dot segments", () => {
    expect(normalizeRelativePath("dir", "a//./b/")).toBe("a/b");
    expect(normalizeRelativePath("dir", "a")).toBe("a");
  });

  it("rejects absolute paths, backslashes, drive letters, and parent segments", () => {
    for (const value of ["/a", String.raw`a\b`, "C:/a", "a/../b", ".."]) {
      expect(() => normalizeRelativePath("dir", value)).toThrow(/relative path|\.\./u);
    }
  });

  it("rejects paths that normalize to nothing, showing the value when there is one", () => {
    expect(() => normalizeRelativePath("dir", "")).toThrow("dir must not be empty");
    expect(() => normalizeRelativePath("dir", "./")).toThrow("dir must not be empty: ./");
  });

  it("rejects reserved first segments only when asked", () => {
    for (const first of [".git", ".kamski", "node_modules"]) {
      expect(() =>
        normalizeRelativePath("dir", `${first}/x`, { reservedFirstSegment: true }),
      ).toThrow(`dir must not be inside ${first}: ${first}/x`);
      expect(normalizeRelativePath("dir", `${first}/x`)).toBe(`${first}/x`);
    }
    expect(normalizeRelativePath("dir", "src", { reservedFirstSegment: true })).toBe("src");
    expect(normalizeRelativePath("dir", "src", { reservedFirstSegment: false })).toBe("src");
  });
});

describe("relative path edges", () => {
  it("rejects a non-string value", () => {
    expect(() => normalizeRelativePath("dir", 42 as never)).toThrow(
      "dir must be a relative path string",
    );
  });
});
