import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { createContentAccess } from "./access.ts";
import { assertCollectionDefinition, assertCollectionName, reference } from "./declare.ts";
import { searchEntries } from "./search.ts";

const entry = (overrides: Record<string, unknown> = {}) => ({
  collection: "posts",
  data: { title: "Oak" },
  id: "a",
  ...overrides,
});

describe("content access errors", () => {
  it("names known keys, collections, and locales exactly", () => {
    expect(() => createContentAccess({ posts: [entry({ extra: 1 })] })).toThrow(
      "known keys are id, locale, collection, data, draft, body, html",
    );
    const access = createContentAccess(
      { posts: [entry()], notes: [entry({ collection: "notes", id: "b" })] },
      { locales: ["en", "ja"] },
    );
    expect(() => access.getCollection("missing" as never)).toThrow(
      'unknown collection "missing" (declared collections: posts, notes)',
    );
    expect(() => access.getCollection("posts", "fr")).toThrow(
      'unknown locale "fr" (declared locales: en, ja)',
    );
  });

  it("requires body and html strings together and keeps draft", () => {
    expect(() => createContentAccess({ posts: [entry({ body: 1, html: "<p>x</p>" })] })).toThrow(
      "must carry body and html strings together",
    );
    expect(() => createContentAccess({ posts: [entry({ body: "x", html: 1 })] })).toThrow(
      "must carry body and html strings together",
    );
    expect(() => createContentAccess({ posts: [entry({ body: "x" })] })).toThrow(
      "must carry body and html strings together",
    );
    const access = createContentAccess({
      posts: [entry({ body: "x", draft: true, html: "<p>x</p>" }), entry({ id: "b" })],
    });
    expect(access.getEntry("posts", "a")).toMatchObject({
      body: "x",
      draft: true,
      html: "<p>x</p>",
    });
    expect(access.getEntry("posts", "b")).not.toHaveProperty("draft");
  });

  it("searches only the wanted locale pool", () => {
    const access = createContentAccess(
      {
        posts: [
          entry({ data: { title: "Oak" }, id: "a", locale: "en" }),
          entry({ data: { title: "Oak" }, id: "b", locale: "ja" }),
          entry({ data: { title: "Oak" }, id: "c" }),
        ],
      },
      { defaultLocale: "en", locales: ["en", "ja"], searchFields: { posts: ["title"] } },
    );
    expect(access.searchCollection("posts", "oak", "ja").map((result) => result.entry.id)).toEqual([
      "b",
    ]);
    expect(access.searchCollection("posts", "oak").map((result) => result.entry.id)).toEqual(["a"]);
  });
});

describe("collection declaration errors", () => {
  const schema = v.object({ title: v.string() });

  it("names the declaration in exact messages and keeps draft and search", () => {
    expect(() =>
      assertCollectionDefinition('collection "posts"', { dir: "x", schema, type: 3 }),
    ).toThrow('kamski content: collection "posts" type must be "content" or "data": 3');
    expect(() =>
      assertCollectionDefinition("collection", { dir: "/abs", schema, type: "data" }),
    ).toThrow("kamski content: collection dir must be a relative path");
    expect(() =>
      assertCollectionDefinition("collection", { dir: "x", schema, search: "title", type: "data" }),
    ).toThrow('search must name the searchable fields, as in search: ["title", "body"]');
    expect(() =>
      assertCollectionDefinition("collection", { dir: "x", draft: 3, schema, type: "data" }),
    ).toThrow('draft must name the boolean field that marks a draft, as in draft: "draft"');
    expect(() =>
      assertCollectionDefinition("collection", { dir: "x", extra: 1, schema, type: "data" }),
    ).toThrow("known keys are type, runtime, dir, schema, trust, localized, draft, search");
    expect(
      assertCollectionDefinition("collection", {
        dir: "x",
        draft: "draft",
        schema,
        runtime: "build",
        search: ["title", "body"],
        type: "content",
        trust: "author",
      }),
    ).toMatchObject({ draft: "draft", search: ["title", "body"] });
  });

  it("names the reference field from the last path segment", () => {
    const schemaFor = reference("authors");
    const root = schemaFor.runAt("", []);
    expect(root.ok).toBe(false);
    if (!root.ok) {
      expect(root.issues[0]?.params).toEqual({ collection: "authors", field: "value" });
    }
    const nested = schemaFor.runAt("", ["author"]);
    expect(nested.ok).toBe(false);
    if (!nested.ok) {
      expect(nested.issues[0]?.params).toEqual({ collection: "authors", field: "author" });
    }
  });
});

describe("search ranking", () => {
  const entries = [
    { data: { tags: [123, "oak"], title: "Pine" }, id: "a" },
    { body: "oak", data: { title: "Pine" }, id: "b" },
    { data: { title: "Oak" }, id: "c" },
    { data: { title: "Straße" }, id: "d" },
  ];

  it("weights earlier fields higher and ignores non-string array items", () => {
    const results = searchEntries(entries, "oak", ["title", "tags", "body"]);
    expect(results.map((result) => result.entry.id)).toEqual(["c", "a", "b"]);
    expect(results.map((result) => result.score)).toEqual([3, 2, 1]);
    expect(searchEntries(entries, "123", ["tags"])).toEqual([]);
    expect(searchEntries(entries, "stryker", ["title", "missing"])).toEqual([]);
    expect(searchEntries(entries, "STRASSE", ["title"])).toEqual([]);
    expect(searchEntries(entries, "straße", ["title"]).map((result) => result.entry.id)).toEqual([
      "d",
    ]);
  });

  it("returns nothing for an empty query or no fields", () => {
    expect(searchEntries(entries, "   ", ["title"])).toEqual([]);
    expect(searchEntries(entries, "oak", [])).toEqual([]);
    expect(searchEntries(entries, "oak  pine", ["title"]).map((result) => result.entry.id)).toEqual(
      ["a", "b", "c"],
    );
  });
});

describe("mutation anchors", () => {
  it("distinguishes body/html type errors from missing pairs", () => {
    expect(() => createContentAccess({ posts: [entry({ body: 1 })] })).not.toThrow(TypeError);
    expect(() => createContentAccess({ posts: [entry({ body: 1 })] })).toThrow(Error);
    expect(() => createContentAccess({ posts: [entry({ html: 1 })] })).not.toThrow(TypeError);
    expect(() => createContentAccess({ posts: [entry({ html: 1 })] })).toThrow(Error);
    expect(() => createContentAccess({ posts: [entry({ body: "x" })] })).toThrow(Error);
  });

  it("searches unlocalized and default pools", () => {
    const plain = createContentAccess(
      { posts: [entry(), entry({ id: "b" })] },
      { searchFields: { posts: ["title"] } },
    );
    expect(plain.searchCollection("posts", "oak").map((result) => result.entry.id)).toEqual([
      "a",
      "b",
    ]);
    const localized = createContentAccess(
      { posts: [entry({ locale: "en" }), entry({ id: "b", locale: "ja" })] },
      { locales: ["en", "ja"], searchFields: { posts: ["title"] } },
    );
    expect(localized.searchCollection("posts", "oak").map((result) => result.entry.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("keeps declaration messages and absent search absent", () => {
    expect(() =>
      assertCollectionDefinition("collection", {
        dir: "x",
        schema: v.object({}),
        type: "data",
      }),
    ).not.toHaveProperty("search");
    expect(() => {
      assertCollectionName(3 as never, "collection name");
    }).toThrow(
      'kamski content: collection name must be a collection name (letters, digits, "_" and "-", starting with a letter): 3',
    );
  });

  it("searches body and joined tag phrases", () => {
    const entries = [
      { data: { tags: ["oak", "pine"], title: "A" }, id: "a" },
      { data: { title: "B" }, id: "b" },
    ];
    expect(searchEntries(entries, "oak pine", ["tags"]).map((result) => result.entry.id)).toEqual([
      "a",
    ]);
    expect(searchEntries(entries, "stryker", ["body"])).toEqual([]);
    expect(searchEntries(entries, "oak  pine", ["tags"]).map((result) => result.entry.id)).toEqual([
      "a",
    ]);
  });
});

describe("search phrase ranking", () => {
  it("ranks a joined tag phrase above scattered terms", () => {
    const entries = [
      { data: { tags: ["pine", "oak"], title: "A" }, id: "a" },
      { data: { tags: ["oak", "pine"], title: "B" }, id: "b" },
    ];
    expect(searchEntries(entries, "oak pine", ["tags"]).map((result) => result.entry.id)).toEqual([
      "b",
      "a",
    ]);
    const schema = v.object({});
    const definition = assertCollectionDefinition("collection", {
      dir: "x",
      runtime: "server",
      schema,
      type: "data",
    });
    expect(Object.hasOwn(definition, "search")).toBe(false);
  });
});
