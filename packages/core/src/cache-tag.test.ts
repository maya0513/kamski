import { describe, expect, it } from "vite-plus/test";
import {
  cacheTagTemplateOf,
  defineCacheTag,
  isCacheTag,
  isCacheTagTarget,
  resolveCacheTagTargets,
} from "./cache-tag.ts";

function forgedTarget(tag: unknown, template: unknown): object {
  const target = { tag, template };
  Object.defineProperty(target, Symbol.for("kamski.cacheTagTarget"), { value: true });
  return target;
}

const books = defineCacheTag("books");
const book = defineCacheTag("book:{slug}");
const docs = defineCacheTag("docs:{path}:{locale}");

describe("defineCacheTag", () => {
  it("declares a frozen typed reference carrying its template", () => {
    expect(books.template).toBe("books");
    expect(book.template).toBe("book:{slug}");
    expect(Object.isFrozen(books)).toBe(true);
    expect(isCacheTag(books)).toBe(true);
    expect(isCacheTag("books")).toBe(false);
    expect(isCacheTag(null)).toBe(false);
    expect(isCacheTag({ template: "books" })).toBe(false);
  });

  it("fills placeholders from strings, numbers, and segment arrays", () => {
    const target = book.for({ slug: "dune" });
    expect(target).toEqual({ tag: "book:dune", template: "book:{slug}" });
    expect(Object.isFrozen(target)).toBe(true);
    expect(isCacheTagTarget(target)).toBe(true);
    expect(isCacheTagTarget(book)).toBe(false);
    expect(docs.for({ locale: "ja", path: ["a", "b"] }).tag).toBe("docs:a/b:ja");
    expect(defineCacheTag("item:{id}").for({ id: 42 }).tag).toBe("item:42");
    expect(defineCacheTag("docs:{path}").for({ path: [] }).tag).toBe("docs:");
    expect(books.for({}).tag).toBe("books");
    expect(defineCacheTag("x:{id}:{id}").for({ id: 1 }).tag).toBe("x:1:1");
    expect(cacheTagTemplateOf(books)).toBe("books");
    expect(cacheTagTemplateOf(target)).toBe("book:{slug}");
  });

  it("rejects templates outside a bounded string with {name} placeholders", () => {
    expect(() => defineCacheTag(42 as never)).toThrow(TypeError);
    expect(() => defineCacheTag(42 as never)).toThrow("cache tag template must be");
    expect(() => defineCacheTag("")).toThrow("cache tag template must be");
    expect(() => defineCacheTag("x".repeat(129))).toThrow("cache tag template must be");
    expect(() => defineCacheTag("book:{slug")).toThrow("write placeholders as {name}");
    expect(() => defineCacheTag("book:slug}")).toThrow("write placeholders as {name}");
    expect(() => defineCacheTag("book:{}")).toThrow("write placeholders as {name}");
    expect(() => defineCacheTag("book:{9slug}")).toThrow("write placeholders as {name}");
    expect(defineCacheTag("x".repeat(128)).template).toHaveLength(128);
  });

  it("rejects values that do not fill exactly the declared placeholders", () => {
    expect(() => book.for(null as never)).toThrow(TypeError);
    expect(() => book.for(null as never)).toThrow("values must be an object naming {slug}");
    expect(() => book.for([] as never)).toThrow("values must be an object");
    expect(() => books.for(null as never)).toThrow("naming no placeholders");
    expect(() => book.for({} as never)).toThrow("placeholder {slug} must be filled");
    expect(() => book.for({ slug: "dune", extra: "x" } as never)).toThrow(
      "has no placeholder {extra}: placeholders are {slug}",
    );
    expect(() => books.for({ slug: "dune" } as never)).toThrow("placeholders are none");
    expect(() => book.for({ slug: "" })).toThrow("must be filled with a non-empty string");
    expect(() => book.for({ slug: "{dune}" })).toThrow("without braces");
    expect(() => book.for({ slug: Number.NaN })).toThrow("must be filled");
    expect(() => book.for({ slug: true as never })).toThrow("must be filled");
    expect(() => book.for({ slug: ["a", ""] })).toThrow("must be filled");
    expect(() => book.for({ slug: "x".repeat(124) })).toThrow(
      "must expand to at most 128 characters",
    );
    expect(book.for({ slug: "x".repeat(123) }).tag).toHaveLength(128);
  });
});

describe("resolveCacheTagTargets", () => {
  it("derives concrete tags and drops duplicates", () => {
    expect(
      resolveCacheTagTargets("endpoint POST /x invalidates", [
        books,
        book.for({ slug: "dune" }),
        books,
        book.for({ slug: "dune" }),
      ]),
    ).toEqual(["books", "book:dune"]);
    expect(resolveCacheTagTargets("subject", [])).toEqual([]);
  });

  it("rejects string tags and unfilled declarations", () => {
    expect(() => resolveCacheTagTargets("endpoint POST /x invalidates", ["books"])).toThrow(
      TypeError,
    );
    expect(() => resolveCacheTagTargets("endpoint POST /x invalidates", ["books"])).toThrow(
      "must list cache tags declared with defineCacheTag(), not string tags",
    );
    expect(() => resolveCacheTagTargets("endpoint POST /x invalidates", [book])).toThrow(
      "lists the cache tag book:{slug} without values: fill its placeholders with .for({ ... })",
    );
    expect(() =>
      resolveCacheTagTargets(
        "subject",
        Array.from({ length: 33 }, () => books),
      ),
    ).toThrow("must list at most 32 cache tags: 33");
    expect(
      resolveCacheTagTargets(
        "subject",
        Array.from({ length: 32 }, () => books),
      ),
    ).toEqual(["books"]);
  });

  it("rejects forged targets whose tag or template is malformed", () => {
    expect(() => resolveCacheTagTargets("subject", [forgedTarget("", "books")])).toThrow(
      "must list cache tags derived with defineCacheTag()",
    );
    expect(() => resolveCacheTagTargets("subject", [forgedTarget(42, "books")])).toThrow(
      "must list cache tags derived with defineCacheTag()",
    );
    expect(() =>
      resolveCacheTagTargets("subject", [forgedTarget("x".repeat(129), "books")]),
    ).toThrow("must list cache tags derived with defineCacheTag()");
    expect(() =>
      resolveCacheTagTargets("subject", [forgedTarget("book:{slug}", "book:{slug}")]),
    ).toThrow("must list cache tags derived with defineCacheTag()");
    expect(() => resolveCacheTagTargets("subject", [forgedTarget("books", "")])).toThrow(
      "cache tag template must be",
    );
    const forgedDeclaration = { template: "" };
    Object.defineProperty(forgedDeclaration, Symbol.for("kamski.cacheTag"), { value: true });
    expect(() => resolveCacheTagTargets("subject", [forgedDeclaration])).toThrow(
      "cache tag template must be",
    );
  });
});
