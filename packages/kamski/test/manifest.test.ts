import { describe, expect, it } from "vite-plus/test";
import { buildRouteManifest, classifyRouteFile, expandStaticPaths } from "../src/manifest.ts";

describe("classifyRouteFile", () => {
  it("classifies pages and index files", () => {
    expect(classifyRouteFile("index.tsx")).toEqual({ kind: "page", pattern: "/" });
    expect(classifyRouteFile("about.tsx")).toEqual({ kind: "page", pattern: "/about" });
    expect(classifyRouteFile("blog/index.tsx")).toEqual({ kind: "page", pattern: "/blog" });
    expect(classifyRouteFile("blog/[slug].tsx")).toEqual({
      kind: "page",
      pattern: "/blog/[slug]",
    });
  });
  it("classifies api routes (only a top-level api/ directory)", () => {
    expect(classifyRouteFile("api/hello.ts")).toEqual({ kind: "api", pattern: "/api/hello" });
    expect(classifyRouteFile("blog/api/x.ts").kind).toBe("page");
    expect(classifyRouteFile("apiary.ts").kind).toBe("page");
  });
  it("classifies the _404 page", () => {
    expect(classifyRouteFile("_404.tsx")).toEqual({ kind: "notfound", pattern: "" });
  });
  it("classifies special files", () => {
    expect(classifyRouteFile("_app.tsx")).toEqual({ kind: "app", pattern: "" });
    expect(classifyRouteFile("_middleware.ts")).toEqual({ kind: "middleware", pattern: "" });
    expect(classifyRouteFile("blog/_layout.tsx")).toEqual({ kind: "layout", pattern: "/blog" });
    expect(classifyRouteFile("_layout.tsx")).toEqual({ kind: "layout", pattern: "/" });
  });
  it("collapses empty path segments", () => {
    expect(classifyRouteFile("blog//post.tsx")).toEqual({ kind: "page", pattern: "/blog/post" });
  });
  it("ignores non-page files and normalizes backslashes", () => {
    expect(classifyRouteFile("style.css")).toEqual({ kind: "ignored", pattern: "" });
    expect(classifyRouteFile(String.raw`blog\post.tsx`)).toEqual({
      kind: "page",
      pattern: "/blog/post",
    });
  });
});

describe("buildRouteManifest", () => {
  it("builds a sorted manifest", () => {
    const manifest = buildRouteManifest([
      "blog/[slug].tsx",
      "index.tsx",
      "about.tsx",
      "_app.tsx",
      "_middleware.ts",
      "blog/_layout.tsx",
      "_layout.tsx",
      "api/hello.ts",
      "notes.md",
    ]);
    expect(manifest.routes.map((r) => r.pattern)).toEqual([
      "/api/hello",
      "/blog/[slug]",
      "/about",
      "/",
    ]);
    expect(manifest.appFile).toBe("_app.tsx");
    expect(manifest.middlewareFiles).toEqual(["_middleware.ts"]);
    expect(manifest.layouts).toEqual([
      { file: "_layout.tsx", pattern: "/" },
      { file: "blog/_layout.tsx", pattern: "/blog" },
    ]);
  });
  it("rejects duplicate patterns and multiple _app files", () => {
    expect(() => buildRouteManifest(["about.tsx", "about/index.tsx"])).toThrow(
      "duplicate route pattern /about",
    );
    expect(() => buildRouteManifest(["_app.tsx", "sub/_app.tsx"])).toThrow("multiple _app");
  });
  it("records the _404 file and rejects duplicates", () => {
    expect(buildRouteManifest(["_404.tsx", "index.tsx"]).notfoundFile).toBe("_404.tsx");
    expect(buildRouteManifest(["index.tsx"]).notfoundFile).toBeNull();
    expect(() => buildRouteManifest(["_404.tsx", "_404.ts"])).toThrow("multiple _404 files");
  });
  it("does not mistake ignored files for the _404 page", () => {
    const manifest = buildRouteManifest(["index.tsx", "notes.md", "style.css"]);
    expect(manifest.notfoundFile).toBeNull();
    expect(manifest.routes).toHaveLength(1);
  });
  it("handles an empty file list", () => {
    expect(buildRouteManifest([])).toEqual({
      appFile: null,
      layouts: [],
      middlewareFiles: [],
      notfoundFile: null,
      routes: [],
    });
  });
});

describe("expandStaticPaths", () => {
  it("expands params into concrete paths with props", () => {
    expect(
      expandStaticPaths("/blog/[slug]", [
        { params: { slug: "a" }, props: { draft: true } },
        { params: { slug: "b c" } },
      ]),
    ).toEqual([
      { path: "/blog/a", params: { slug: "a" }, props: { draft: true } },
      { path: "/blog/b%20c", params: { slug: "b c" }, props: {} },
    ]);
    expect(expandStaticPaths("/files/[...path]", [{ params: { path: ["x", "y z"] } }])).toEqual([
      { path: "/files/x/y%20z", params: { path: "x/y z" }, props: {} },
    ]);
    expect(expandStaticPaths("/about", [{ params: {} }])).toEqual([
      { path: "/about", params: {}, props: {} },
    ]);
  });
  it("rejects missing or mistyped params", () => {
    expect(() => expandStaticPaths("/blog/[slug]", [{ params: {} }])).toThrow("missing param slug");
    expect(() => expandStaticPaths("/blog/[slug]", [{ params: { slug: ["a"] } }])).toThrow(
      "must be a string",
    );
    expect(() => expandStaticPaths("/f/[...p]", [{ params: {} }])).toThrow("missing param p");
    expect(() => expandStaticPaths("/f/[...p]", [{ params: { p: "x" } }])).toThrow(
      "must be an array",
    );
  });
  it("treats segments with unbalanced brackets as static text", () => {
    expect(expandStaticPaths("/[abc", [{ params: {} }])).toEqual([
      { params: {}, path: "/[abc", props: {} },
    ]);
    expect(expandStaticPaths("/[...abc", [{ params: {} }])).toEqual([
      { params: {}, path: "/[...abc", props: {} },
    ]);
    expect(expandStaticPaths("/abc]", [{ params: {} }])).toEqual([
      { params: {}, path: "/abc]", props: {} },
    ]);
  });
  it("rejects the reserved params key inside props", () => {
    expect(() =>
      expandStaticPaths("/blog/[slug]", [
        { params: { slug: "a" }, props: { params: "collision" } },
      ]),
    ).toThrow("reserved key");
  });
});
