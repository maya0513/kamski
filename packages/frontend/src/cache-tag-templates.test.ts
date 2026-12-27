import { describe, expect, it } from "vite-plus/test";
import { expandCacheTags, normalizePageCache } from "./routing/load.ts";

describe("declared cache tag templates", () => {
  it("accepts placeholders naming route params and expands them per request", () => {
    const normalized = normalizePageCache("/books/[slug]", {
      tags: ["books", "book:{slug}", "book:{slug}"],
      ttlSeconds: 60,
    });
    expect(normalized.tags).toEqual(["books", "book:{slug}"]);
    expect(expandCacheTags("/books/[slug]", normalized.tags, { slug: "dune" })).toEqual([
      "books",
      "book:dune",
    ]);
    expect(
      expandCacheTags("/docs/[...rest]", ["docs:{rest}", "docs:{rest}"], { rest: ["a", "b"] }),
    ).toEqual(["docs:a/b"]);
    expect(expandCacheTags("/docs/[...rest]", ["docs:{rest}"], { rest: ["a/b"] })).toEqual([
      "docs:a/b",
    ]);
    expect(
      normalizePageCache("/docs/[...rest]", { tags: ["docs:{rest}"], ttlSeconds: 60 }).tags,
    ).toEqual(["docs:{rest}"]);
    expect(expandCacheTags("/books/[slug]", ["book:{slug}"], { slug: "{slug}" })).toEqual([
      "book:{slug}",
    ]);
  });

  it("rejects placeholders naming no route param", () => {
    expect(() =>
      normalizePageCache("/books/[slug]", { tags: ["book:{id}"], ttlSeconds: 60 }),
    ).toThrow(
      "cache for /books/[slug] must name route params in tag placeholders: book:{id} names {id}",
    );
    expect(() => normalizePageCache("/books", { tags: ["book:{slug}"], ttlSeconds: 60 })).toThrow(
      "must name route params in tag placeholders",
    );
  });

  it("rejects malformed placeholders", () => {
    for (const tag of ["book:{slug", "book:slug}", "book:{}", "book:}x{slug}", "book:{slug}}"]) {
      expect(() => normalizePageCache("/books/[slug]", { tags: [tag], ttlSeconds: 60 })).toThrow(
        `cache for /books/[slug] must write tag placeholders as {param}: ${tag}`,
      );
    }
  });

  it("rejects expansion without the param and past the tag length bound", () => {
    expect(() => expandCacheTags("/books/[slug]", ["book:{slug}"], {})).toThrow(
      "cache for /books/[slug] tag book:{slug} needs param slug and the route supplied none",
    );
    expect(() =>
      expandCacheTags("/books/[slug]", ["book:{slug}"], { slug: "x".repeat(200) }),
    ).toThrow("cache for /books/[slug] must expand tags to at most 128 characters");
  });
});
