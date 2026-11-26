import { describe, expect, it } from "vite-plus/test";
import {
  comparePatterns,
  createRouter,
  matchPattern,
  parsePattern,
  sortPatterns,
} from "../src/router.ts";

describe("parsePattern", () => {
  it("parses root", () => {
    expect(parsePattern("/")).toEqual([]);
  });
  it("parses static, param and rest segments", () => {
    expect(parsePattern("/blog/[slug]/[...rest]")).toEqual([
      { kind: "static", value: "blog" },
      { kind: "param", name: "slug" },
      { kind: "rest", name: "rest" },
    ]);
  });
  it("rejects patterns without a leading slash", () => {
    expect(() => parsePattern("blog")).toThrow("must start with /");
  });
  it("rejects invalid param names", () => {
    expect(() => parsePattern("/[1bad]")).toThrow("invalid param name");
    expect(() => parsePattern("/[...]")).toThrow("invalid param name");
    expect(() => parsePattern("/[id!]")).toThrow("invalid param name");
    expect(() => parsePattern("/[id x]")).toThrow("invalid param name");
  });
  it("rejects rest segments that are not last", () => {
    expect(() => parsePattern("/[...rest]/more")).toThrow("must be last");
  });
  it("rejects duplicate param names", () => {
    expect(() => parsePattern("/[id]/[id]")).toThrow("duplicate param name");
    expect(() => parsePattern("/[id]/[...id]")).toThrow("duplicate param name");
  });
  it("rejects malformed segments", () => {
    expect(() => parsePattern("/foo[bar]")).toThrow("malformed segment");
    expect(() => parsePattern("/abc]")).toThrow("malformed segment");
    expect(() => parsePattern("/[abc")).toThrow("malformed segment");
    expect(() => parsePattern("/[...abc")).toThrow("malformed segment");
  });
});

describe("matchPattern", () => {
  it("matches the root", () => {
    expect(matchPattern("/", "/")).toEqual({});
  });
  it("matches static and param segments and decodes params", () => {
    expect(matchPattern("/blog/[slug]", "/blog/hello%20world")).toEqual({
      slug: "hello world",
    });
  });
  it("matches rest segments including empty", () => {
    expect(matchPattern("/files/[...path]", "/files/a/b.txt")).toEqual({ path: "a/b.txt" });
    expect(matchPattern("/files/[...path]", "/files")).toEqual({ path: "" });
  });
  it("returns null on static mismatch, missing and extra segments", () => {
    expect(matchPattern("/about", "/other")).toBeNull();
    expect(matchPattern("/a/[b]", "/a")).toBeNull();
    expect(matchPattern("/a", "/a/b")).toBeNull();
  });
  it("ignores trailing slashes", () => {
    expect(matchPattern("/about", "/about/")).toEqual({});
  });
});

describe("specificity", () => {
  it("orders static over param over rest", () => {
    expect(sortPatterns(["/[...rest]", "/[id]", "/about", "/"])).toEqual([
      "/about",
      "/[id]",
      "/",
      "/[...rest]",
    ]);
  });
  it("compares equal patterns as equal and falls back to lexicographic order", () => {
    expect(comparePatterns("/a", "/a")).toBe(0);
    expect(comparePatterns("/a", "/b")).toBeLessThan(0);
    expect(comparePatterns("/b", "/a")).toBeGreaterThan(0);
  });
});

describe("createRouter", () => {
  it("matches the most specific route first", () => {
    const router = createRouter([
      { pattern: "/[slug]", value: "param" },
      { pattern: "/about", value: "static" },
    ]);
    expect(router.match("/about")).toEqual({ params: {}, pattern: "/about", value: "static" });
    expect(router.match("/other")).toEqual({
      params: { slug: "other" },
      pattern: "/[slug]",
      value: "param",
    });
  });
  it("returns null when nothing matches", () => {
    const router = createRouter([{ pattern: "/a", value: 1 }]);
    expect(router.match("/nope")).toBeNull();
  });
});
