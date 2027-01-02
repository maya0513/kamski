import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { createContentAccess } from "./access.ts";
import { defineCollection, defineCollections } from "./declare.ts";
import { searchEntries } from "./search.ts";

const postSchema = v.object({
  draft: v.boolean(),
  tags: v.array(v.string()),
  title: v.string(),
});
const collections = defineCollections({
  posts: defineCollection({
    runtime: "server",
    type: "content",
    trust: "author",
    dir: "content/posts",
    draft: "draft",
    schema: postSchema,
    search: ["title", "tags", "body"],
  }),
});

function access() {
  return createContentAccess<typeof collections>(
    {
      posts: [
        {
          id: "oak",
          collection: "posts",
          data: { draft: false, tags: ["trees"], title: "Counting rings in an oak" },
          body: "The oak fell in winter. Oak rings tell years.",
        },
        {
          id: "river",
          collection: "posts",
          data: { draft: true, tags: ["water"], title: "River notes" },
          draft: true,
          body: "An oak by the river.",
        },
      ],
    },
    { searchFields: { posts: ["title", "tags", "body"] } },
  );
}

describe("searchCollection", () => {
  it("ranks title matches over body matches and keeps the draft marker", () => {
    const results = access().searchCollection("posts", "oak");
    expect(results.map((result) => result.entry.id)).toEqual(["oak", "river"]);
    expect(results[0]?.score).toBeGreaterThan(results[1]?.score ?? 0);
    expect(results[1]?.entry.draft).toBe(true);
  });

  it("matches substrings in text without spaces", () => {
    const results = searchEntries(
      [{ id: "a", collection: "posts", data: { title: "冬の川辺を歩く" }, body: "" }],
      "川辺",
      ["title"],
    );
    expect(results).toHaveLength(1);
  });

  it("answers no results for an empty query", () => {
    expect(access().searchCollection("posts", "  ")).toEqual([]);
  });

  it("names the declaration when a collection declares no search fields", () => {
    const bare = createContentAccess<typeof collections>({ posts: [] });
    expect(() => bare.searchCollection("posts", "oak")).toThrow(
      'collection "posts" declares no search fields',
    );
  });
});

describe("draft and search declarations", () => {
  it("validates the declaration shapes", () => {
    const schema = v.object({ title: v.string() });
    expect(() =>
      defineCollection({
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "content/posts",
        draft: "",
        schema,
      }),
    ).toThrow("draft must name the boolean field");
    expect(() =>
      defineCollection({
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "content/posts",
        schema,
        search: [],
      }),
    ).toThrow("search must name the searchable fields");
    expect(() =>
      defineCollection({
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "content/posts",
        schema,
        search: ["title", "title"],
      }),
    ).toThrow("search must not repeat a field: title");
  });
});

describe("search and draft edge cases", () => {
  it("breaks score ties by id and locale and skips non-text fields", () => {
    const entries = [
      { id: "b", locale: "ja", collection: "posts", data: { count: 3, title: "oak" }, body: "" },
      { id: "a", locale: "ja", collection: "posts", data: { count: 3, title: "oak" }, body: "" },
      { id: "a", locale: "en", collection: "posts", data: { count: 3, title: "oak" }, body: "" },
    ];
    const results = searchEntries(entries, "oak", ["title", "count"]);
    expect(results.map((result) => `${result.entry.id}:${result.entry.locale}`)).toEqual([
      "a:en",
      "a:ja",
      "b:ja",
    ]);
    expect(searchEntries(entries, "oak", [])).toEqual([]);
  });

  it("rejects a draft marker that is not true", () => {
    expect(() =>
      createContentAccess<typeof collections>({
        posts: [
          {
            id: "x",
            collection: "posts",
            data: { draft: false, tags: [], title: "X" },
            draft: false,
            body: "",
          },
        ],
      }),
    ).toThrow("draft must be true when present");
  });

  it("searches within the requested locale", () => {
    const localized = createContentAccess<typeof collections>(
      {
        posts: [
          {
            id: "oak",
            locale: "en",
            collection: "posts",
            data: { draft: false, tags: [], title: "Oak" },
            body: "",
          },
          {
            id: "oak",
            locale: "ja",
            collection: "posts",
            data: { draft: false, tags: [], title: "Oak" },
            body: "",
          },
        ],
      },
      { defaultLocale: "en", locales: ["en", "ja"], searchFields: { posts: ["title"] } },
    );
    const results = localized.searchCollection("posts", "oak", "ja");
    expect(results.map((result) => result.entry.locale)).toEqual(["ja"]);
  });
});

describe("search declaration field validation", () => {
  it("rejects empty and non-string search fields", () => {
    const schema = v.object({ title: v.string() });
    expect(() =>
      defineCollection({
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "content/posts",
        schema,
        search: [""],
      }),
    ).toThrow("search fields must be non-empty strings");
    expect(() =>
      defineCollection({
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "content/posts",
        schema,
        search: [42] as unknown as string[],
      }),
    ).toThrow("search fields must be non-empty strings");
  });

  it("treats a missing body as empty and orders reverse ids", () => {
    const entries = [
      { id: "b", collection: "posts", data: { title: "oak" } },
      { id: "a", collection: "posts", data: { title: "oak" } },
    ];
    expect(searchEntries(entries, "oak", ["body"])).toEqual([]);
    expect(searchEntries(entries, "oak", ["title"]).map((result) => result.entry.id)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("search tie without locales", () => {
  it("orders same-id entries by locale presence", () => {
    const entries = [
      { id: "a", locale: "en", collection: "posts", data: { title: "oak" }, body: "" },
      { id: "a", collection: "posts", data: { title: "oak" }, body: "" },
    ];
    const results = searchEntries(entries, "oak", ["title"]);
    expect(results.map((result) => result.entry.locale)).toEqual(["en", undefined]);
  });
});

describe("search tie with neither locale", () => {
  it("keeps same-id entries without locales together", () => {
    const entries = [
      { id: "a", collection: "posts", data: { title: "oak" }, body: "" },
      { id: "a", collection: "posts", data: { title: "oak" }, body: "" },
    ];
    expect(searchEntries(entries, "oak", ["title"])).toHaveLength(2);
  });
});

describe("search ranking across terms", () => {
  const entries = [
    {
      id: "repeated",
      collection: "posts",
      data: { title: "oak oak oak oak" },
      body: "oak oak",
    },
    {
      id: "both",
      collection: "posts",
      data: { title: "notes" },
      body: "an oak by the river",
    },
    {
      id: "scattered",
      collection: "posts",
      data: { title: "river river river" },
      body: "oak",
    },
    {
      id: "phrase",
      collection: "posts",
      data: { title: "notes" },
      body: "the oak river bank",
    },
    {
      id: "none",
      collection: "posts",
      data: { title: "stone" },
      body: "stone",
    },
  ];

  it("ranks more matched terms first, then the phrase, then the score", () => {
    const results = searchEntries(entries, "oak river", ["title", "body"]);
    expect(results.map((result) => result.entry.id)).toEqual([
      "phrase",
      "scattered",
      "both",
      "repeated",
    ]);
    const repeated = results.find((result) => result.entry.id === "repeated");
    const both = results.find((result) => result.entry.id === "both");
    expect(repeated?.score).toBeGreaterThan(both?.score ?? 0);
  });

  it("counts a repeated query term once for the matched-term rank", () => {
    const results = searchEntries(entries, "oak oak river", ["title", "body"]);
    expect(results[0]?.entry.id).toBe("scattered");
    expect(results.map((result) => result.entry.id)).toContain("repeated");
  });

  it("ranks an entry matching every term over one matching a single term in one field", () => {
    const results = searchEntries(
      [
        { id: "one", collection: "posts", data: { title: "oak" }, body: "" },
        { id: "every", collection: "posts", data: { title: "river oak" }, body: "" },
      ],
      "oak river",
      ["title"],
    );
    expect(results.map((result) => result.entry.id)).toEqual(["every", "one"]);
  });

  it("keeps single-term results in score order", () => {
    const results = searchEntries(entries, "oak", ["title", "body"]);
    expect(results.map((result) => result.entry.id)).toEqual([
      "repeated",
      "both",
      "phrase",
      "scattered",
    ]);
  });
});

describe("search phrase rank in both input orders", () => {
  const scattered = {
      id: "scattered",
      collection: "posts",
      data: { title: "river" },
      body: "oak",
    },
    phrase = {
      id: "phrase",
      collection: "posts",
      data: { title: "notes" },
      body: "oak river",
    };

  it("puts the phrase match first either way", () => {
    for (const entries of [
      [scattered, phrase],
      [phrase, scattered],
    ]) {
      const results = searchEntries(entries, "oak river", ["title", "body"]);
      expect(results.map((result) => result.entry.id)).toEqual(["phrase", "scattered"]);
    }
  });
});

function tied(locale: string | undefined, mark: string) {
  return {
    data: { mark, title: "oak" },
    id: "a",
    ...(locale === undefined ? {} : { locale }),
  };
}

describe("search locale tie-breaks", () => {
  it("orders same-id entries by locale, then by locale presence", () => {
    const byLocale = searchEntries([tied("en", "en"), tied("ja", "ja")], "oak", ["title"]);
    expect(byLocale.map((result) => result.entry.data.mark)).toEqual(["en", "ja"]);
    const presence = searchEntries([tied(undefined, "plain"), tied("zz", "zz")], "oak", ["title"]);
    expect(presence.map((result) => result.entry.data.mark)).toEqual(["zz", "plain"]);
    const reversed = searchEntries([tied("zz", "zz"), tied(undefined, "plain")], "oak", ["title"]);
    expect(reversed.map((result) => result.entry.data.mark)).toEqual(["zz", "plain"]);
    const same = searchEntries([tied(undefined, "first"), tied(undefined, "second")], "oak", [
      "title",
    ]);
    expect(same.map((result) => result.entry.data.mark)).toEqual(["first", "second"]);
  });

  it("does not match text in a missing field", () => {
    expect(searchEntries([tied(undefined, "x")], "was", ["missing"])).toEqual([]);
  });
});

describe("search text normalization", () => {
  const entries = [
    { id: "composed", data: { title: "Caf\u00E9 notes" } },
    { id: "decomposed", data: { title: "Cafe\u0301 notes" } },
    { id: "fullwidth", data: { title: "\uFF2B\uFF21\uFF2D\uFF33\uFF2B\uFF29 guide" } },
    { id: "kana", data: { title: "\u30AB\u30BF\u30AB\u30CA" } },
    { id: "ligature", data: { title: "the \uFB01le" } },
  ];

  it("matches composed and decomposed accents in either direction", () => {
    const composed = searchEntries(entries, "caf\u00E9", ["title"]);
    expect(composed.map((result) => result.entry.id).toSorted()).toEqual([
      "composed",
      "decomposed",
    ]);
    const decomposed = searchEntries(entries, "cafe\u0301", ["title"]);
    expect(decomposed.map((result) => result.entry.id).toSorted()).toEqual([
      "composed",
      "decomposed",
    ]);
  });

  it("matches fullwidth, halfwidth kana, and ligature forms", () => {
    expect(searchEntries(entries, "kamski", ["title"]).map((r) => r.entry.id)).toEqual([
      "fullwidth",
    ]);
    expect(
      searchEntries(entries, "\uFF76\uFF80\uFF76\uFF85", ["title"]).map((r) => r.entry.id),
    ).toEqual(["kana"]);
    expect(searchEntries(entries, "file", ["title"]).map((r) => r.entry.id)).toEqual(["ligature"]);
    expect(searchEntries(entries, "\uFF4B\uFF41\uFF4D\uFF53\uFF4B\uFF49", ["title"])).toHaveLength(
      1,
    );
  });
});
