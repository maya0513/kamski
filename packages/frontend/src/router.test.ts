import { describe, expect, it } from "vite-plus/test";
import {
  assertNoEndpointConflicts,
  createRouter,
  matchPattern,
  parsePattern,
  patternsOverlap,
  sortByPattern,
} from "./routing/router.ts";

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
    expect(() => parsePattern("blog")).toThrow('must start with "/"');
    expect(() => parsePattern(123 as never)).toThrow('route pattern "123" must start with "/"');
  });
  it("rejects invalid param names", () => {
    expect(() => parsePattern("/[1bad]")).toThrow("must start with a letter or underscore");
    expect(() => parsePattern("/[...]")).toThrow("must start with a letter or underscore");
    expect(() => parsePattern("/[id!]")).toThrow("must start with a letter or underscore");
    expect(() => parsePattern("/[id x]")).toThrow("must start with a letter or underscore");
  });
  it("rejects rest segments that are not last", () => {
    expect(() => parsePattern("/[...rest]/more")).toThrow("must be the last segment");
  });
  it("rejects duplicate param names", () => {
    expect(() => parsePattern("/[id]/[id]")).toThrow("appears more than once");
    expect(() => parsePattern("/[id]/[...id]")).toThrow("appears more than once");
  });
  it("rejects malformed segments", () => {
    expect(() => parsePattern("/foo[bar]")).toThrow("is malformed");
    expect(() => parsePattern("/abc]")).toThrow("is malformed");
    expect(() => parsePattern("/[abc")).toThrow("is malformed");
    expect(() => parsePattern("/[...abc")).toThrow("is malformed");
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
  it("compares static segments after decoding, like the backend matcher", () => {
    expect(matchPattern("/café", "/caf%C3%A9")).toEqual({});
    expect(matchPattern("/café/[id]", "/caf%C3%A9/x")).toEqual({ id: "x" });
  });
  it("treats a malformed percent encoding as the raw string instead of throwing", () => {
    expect(matchPattern("/blog/[slug]", "/blog/%E0%A4%A")).toEqual({ slug: "%E0%A4%A" });
    expect(matchPattern("/%E0%A4%A", "/%E0%A4%A")).toEqual({});
    expect(matchPattern("/files/[...path]", "/files/%E0%A4%A/b")).toEqual({
      path: ["%E0%A4%A", "b"],
    });
    expect(matchPattern("/blog/[slug]", "/blog/%E0%A4")).toEqual({ slug: "%E0%A4" });
  });
  it("matches rest segments including empty", () => {
    expect(matchPattern("/files/[...path]", "/files/a/b.txt")).toEqual({ path: ["a", "b.txt"] });
    expect(matchPattern("/files/[...path]", "/files")).toEqual({ path: [] });
    expect(matchPattern("/files/[...path]", "/files/a%2Fb")).toEqual({ path: ["a/b"] });
    expect(matchPattern("/files/[...path]", "/files/a/b")).toEqual({ path: ["a", "b"] });
  });
  it("returns null on static mismatch, missing and extra segments", () => {
    expect(matchPattern("/about", "/other")).toBeNull();
    expect(matchPattern("/a/[b]", "/a")).toBeNull();
    expect(matchPattern("/a", "/a/b")).toBeNull();
  });
  it("keeps a __proto__ param and rejects control characters in params", () => {
    const params = matchPattern("/[__proto__]", "/x");
    expect(params?.["__proto__"]).toBe("x");
    expect(Object.hasOwn(params ?? {}, "__proto__")).toBe(true);
    expect(matchPattern("/blog/[slug]", "/blog/%00")).toBeNull();
    expect(matchPattern("/files/[...path]", "/files/a/%1fb")).toBeNull();
    expect(matchPattern("/files/[...path]", "/files/a/b")).toEqual({ path: ["a", "b"] });
  });
  it("matches a slash variant only to identify its canonical route", () => {
    expect(matchPattern("/about", "/about/")).toEqual({});
    expect(() => parsePattern("/about/")).toThrow("not canonical");
    expect(() => parsePattern("//about")).toThrow("not canonical");
    expect(parsePattern("/")).toEqual([]);
  });
});

describe("specificity", () => {
  it("orders static over param over rest", () => {
    const sorted = sortByPattern(
      ["/[...rest]", "/[id]", "/about", "/"].map((pattern) => ({ pattern })),
    );
    expect(sorted.map(({ pattern }) => pattern)).toEqual(["/about", "/[id]", "/", "/[...rest]"]);
  });
  it("keeps equal patterns and falls back to lexicographic order", () => {
    const sorted = sortByPattern([{ pattern: "/b" }, { pattern: "/a" }, { pattern: "/a" }]);
    expect(sorted.map(({ pattern }) => pattern)).toEqual(["/a", "/a", "/b"]);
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
    expect(router.match("/")).toBeNull();
    expect(createRouter([]).match("/a")).toBeNull();
  });
  it("keeps sorted priority among routes sharing a first segment", () => {
    const router = createRouter([
      { pattern: "/[slug]/edit", value: "param-edit" },
      { pattern: "/blog/[slug]", value: "blog-param" },
      { pattern: "/blog/about", value: "blog-static" },
      { pattern: "/blog/[...rest]", value: "blog-rest" },
    ]);
    expect(router.match("/blog/about")?.value).toBe("blog-static");
    expect(router.match("/blog/hello")?.value).toBe("blog-param");
    expect(router.match("/blog/a/b")?.value).toBe("blog-rest");
    expect(router.match("/news/edit")?.value).toBe("param-edit");
  });
  it("falls through to param-first routes when the static list does not match", () => {
    const router = createRouter([
      { pattern: "/[slug]/edit", value: "param-edit" },
      { pattern: "/blog/about", value: "blog-about" },
    ]);
    expect(router.match("/blog/edit")?.value).toBe("param-edit");
    expect(router.match("/blog/about")?.value).toBe("blog-about");
  });
  it("indexes sibling routes by their second segment", () => {
    const router = createRouter([
      { pattern: "/blog/post-0/comments", value: "comments" },
      { pattern: "/blog/post-0", value: "post-0" },
      { pattern: "/blog/[slug]", value: "post" },
    ]);
    expect(router.match("/blog/post-0/comments")?.value).toBe("comments");
    expect(router.match("/blog/post-0")?.value).toBe("post-0");
    expect(router.match("/blog/hello")?.value).toBe("post");
    expect(router.match("/blog/post-0/extra/deep")).toBeNull();
  });
  it("matches root and rest-first routes at the root path", () => {
    const router = createRouter([
      { pattern: "/[...rest]", value: "rest" },
      { pattern: "/", value: "home" },
      { pattern: "/about", value: "about" },
    ]);
    expect(router.match("/")?.value).toBe("home");
    expect(router.match("/about")?.value).toBe("about");
    expect(router.match("/anything/else")).toEqual({
      params: { rest: ["anything", "else"] },
      pattern: "/[...rest]",
      value: "rest",
    });
    const restOnly = createRouter([{ pattern: "/[...rest]", value: "rest" }]);
    expect(restOnly.match("/")).toEqual({
      params: { rest: [] },
      pattern: "/[...rest]",
      value: "rest",
    });
  });
});

describe("patternsOverlap", () => {
  it("compares static and param segments", () => {
    expect(patternsOverlap("/about", "/about")).toBe(true);
    expect(patternsOverlap("/about", "/other")).toBe(false);
    expect(patternsOverlap("/users/[id]", "/users/new")).toBe(true);
    expect(patternsOverlap("/users/[id]", "/users/[name]")).toBe(true);
    expect(patternsOverlap("/users/[id]", "/posts/[id]")).toBe(false);
    expect(patternsOverlap("/users", "/users/[id]")).toBe(false);
    expect(patternsOverlap("/", "/")).toBe(true);
    expect(patternsOverlap("/", "/about")).toBe(false);
    expect(patternsOverlap("/about", "/")).toBe(false);
  });
  it("treats a rest segment as overlapping everything below it", () => {
    expect(patternsOverlap("/docs/[...rest]", "/docs/a/b")).toBe(true);
    expect(patternsOverlap("/docs/a/b", "/docs/[...rest]")).toBe(true);
    expect(patternsOverlap("/docs/a", "/docs/[...rest]")).toBe(true);
    expect(patternsOverlap("/docs/[...rest]", "/blog/a")).toBe(false);
    expect(patternsOverlap("/[...rest]", "/anything/at/all")).toBe(true);
  });
});

describe("assertNoEndpointConflicts", () => {
  it("rejects a GET endpoint that overlaps a page pattern", () => {
    expect(() => {
      assertNoEndpointConflicts(["/about"], [{ method: "GET", path: "/about" }]);
    }).toThrow("route conflict: page /about overlaps endpoint GET /about");
    expect(() => {
      assertNoEndpointConflicts(["/users/[id]"], [{ method: "HEAD", path: "/users/new" }]);
    }).toThrow("route conflict: page /users/[id] overlaps endpoint HEAD /users/new");
  });
  it("allows non-GET endpoints and non-overlapping paths to coexist with pages", () => {
    expect(() => {
      assertNoEndpointConflicts(["/about"], [{ method: "POST", path: "/about" }]);
    }).not.toThrow();
    expect(() => {
      assertNoEndpointConflicts(["/about"], [{ method: "GET", path: "/api/about" }]);
    }).not.toThrow();
    expect(() => {
      assertNoEndpointConflicts([], [{ method: "GET", path: "/about" }]);
    }).not.toThrow();
    expect(() => {
      assertNoEndpointConflicts(["/about"], []);
    }).not.toThrow();
  });
});

describe("createRouter exact static routes", () => {
  it("prefers the exact static route over param and rest routes", () => {
    const router = createRouter([
      { pattern: "/[...rest]", value: "rest" },
      { pattern: "/blog/[slug]", value: "param" },
      { pattern: "/blog/hello", value: "static" },
      { pattern: "/", value: "root" },
    ]);
    expect(router.match("/blog/hello")?.value).toBe("static");
    expect(router.match("/blog/other")?.value).toBe("param");
    expect(router.match("/")?.value).toBe("root");
    expect(router.match("/blog/hello/")?.value).toBe("static");
    expect(router.match("/blog/%68ello")?.value).toBe("static");
  });

  it("does not exact-match a static pattern through its percent-encoded form", () => {
    const router = createRouter([
      { pattern: "/%41", value: "percent" },
      { pattern: "/[slug]", value: "param" },
    ]);
    expect(router.match("/%41")).toEqual({
      params: { slug: "A" },
      pattern: "/[slug]",
      value: "param",
    });
    expect(router.match("/A")?.value).toBe("param");
  });

  it("rejects non-canonical static patterns", () => {
    expect(() => createRouter([{ pattern: "/blog/", value: "trailing" }])).toThrow("not canonical");
  });
});

describe("createRouter sibling routes", () => {
  it("matches later routes that share the first two static segments", () => {
    const router = createRouter([
      { pattern: "/a/b/[id]/edit", value: "edit" },
      { pattern: "/a/b/[id]/view", value: "view" },
      { pattern: "/a/c/[id]/view", value: "other" },
    ]);
    expect(router.match("/a/b/7/view")).toEqual({
      params: { id: "7" },
      pattern: "/a/b/[id]/view",
      value: "view",
    });
    expect(router.match("/a/b/7/edit")?.value).toBe("edit");
  });
});
