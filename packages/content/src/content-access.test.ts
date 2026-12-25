import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { createContentAccess } from "./access.ts";
import { defineCollection, defineCollections, reference } from "./declare.ts";

const authorSchema = v.object({ name: v.string() });
const postSchema = v.object({ title: v.string(), author: reference("authors") });
const collections = defineCollections({
  authors: defineCollection({
    runtime: "server",
    type: "data",
    dir: "content/authors",
    schema: authorSchema,
  }),
  posts: defineCollection({
    runtime: "server",
    type: "content",
    trust: "author",
    dir: "content/posts",
    schema: postSchema,
  }),
});

function access() {
  return createContentAccess<typeof collections>(
    {
      authors: [{ id: "maya", collection: "authors", data: { name: "Maya" } }],
      posts: [
        {
          id: "hello",
          collection: "posts",
          data: { title: "Hello", author: { collection: "authors", id: "maya" } },
          body: "# Hello\n",
        },
      ],
    },
    { renderHtml: (body) => body.replace("# Hello", "<h1>Hello</h1>") },
  );
}

describe("createContentAccess", () => {
  it("serves collections, entries, and references with entry types", () => {
    const content = access();
    const posts = content.getCollection("posts");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.data.title).toBe("Hello");
    expect(posts[0]?.html).toContain("<h1>Hello</h1>");
    const post = content.getEntry("posts", "hello");
    expect(post?.id).toBe("hello");
    expect(content.getEntry("posts", "missing")).toBeUndefined();
    if (post === undefined) {
      throw new Error("expected the hello post");
    }
    const author = content.resolveReference(post.data.author);
    expect(author.data.name).toBe("Maya");
  });

  it("freezes entries and their data", () => {
    const content = access();
    const posts = content.getCollection("posts");
    expect(Object.isFrozen(posts)).toBe(true);
    expect(Object.isFrozen(posts[0])).toBe(true);
    expect(Object.isFrozen(posts[0]?.data)).toBe(true);
    expect(Object.isFrozen(posts[0]?.data.author)).toBe(true);
    const withFunction = createContentAccess({
      posts: [
        {
          id: "a",
          collection: "posts",
          data: { nested: { flag: true }, run: () => 1 },
        },
      ],
    });
    const entry = withFunction.getEntry("posts", "a") as
      | { data: { nested: object; run: unknown } }
      | undefined;
    expect(Object.isFrozen(entry?.data.nested)).toBe(true);
    expect(Object.isFrozen(entry?.data.run)).toBe(false);
  });

  it("names unknown collections and missing reference targets", () => {
    const content = access();
    expect(() => content.getCollection("nope" as never)).toThrow(
      'unknown collection "nope" (declared collections: authors, posts)',
    );
    expect(() => content.getEntry("nope" as never, "x")).toThrow("unknown collection");
    expect(() => content.resolveReference({ collection: "authors", id: "ghost" })).toThrow(
      'reference to collection "authors" id "ghost" has no entry',
    );
    expect(() => content.resolveReference("maya" as never)).toThrow(
      "resolveReference expects a reference value",
    );
    expect(() => content.resolveReference(null as never)).toThrow(
      "resolveReference expects a reference value",
    );
    expect(() => content.resolveReference({ collection: 3, id: "maya" } as never)).toThrow(
      "resolveReference expects a reference value",
    );
    expect(() => content.resolveReference({ collection: "authors", id: 3 } as never)).toThrow(
      "resolveReference expects a reference value",
    );
    expect(() => content.resolveReference({ collection: "nope", id: "x" } as never)).toThrow(
      "unknown collection",
    );
  });

  it("reports an empty declaration in the unknown-collection message", () => {
    const empty = createContentAccess<Record<string, never>>({});
    expect(() => empty.getCollection("posts" as never)).toThrow("declared collections: none");
  });

  it("rejects malformed generated data", () => {
    expect(() => createContentAccess(null)).toThrow("generated content data must be an object");
    expect(() => createContentAccess({ posts: {} })).toThrow("must be an array of entries");
    expect(() => createContentAccess({ posts: ["x"] })).toThrow("must be an object");
    expect(() =>
      createContentAccess({
        posts: [{ id: "a", collection: "posts", data: {}, extra: 1 }],
      }),
    ).toThrow(
      'kamski content: entry of collection "posts" has an unknown key "extra": known keys are',
    );
    expect(() =>
      createContentAccess({ posts: [{ id: "", collection: "posts", data: {} }] }),
    ).toThrow("must have a string id");
    expect(() =>
      createContentAccess({ posts: [{ id: 3, collection: "posts", data: {} }] }),
    ).toThrow("must have a string id");
    expect(() =>
      createContentAccess({ posts: [{ id: "a", collection: "authors", data: {} }] }),
    ).toThrow('declares collection "authors" inside collection "posts"');
    expect(() =>
      createContentAccess({ posts: [{ id: "a", collection: "posts", data: [] }] }),
    ).toThrow("must have a data object");
    expect(() =>
      createContentAccess({
        posts: [{ id: "a", collection: "posts", data: {}, body: 1 }],
      }),
    ).toThrow("must carry a body string");
    expect(() =>
      createContentAccess({
        posts: [{ id: "a", collection: "posts", data: {}, body: "x", html: "<p>x</p>" }],
      }),
    ).toThrow('unknown key "html"');
    expect(() =>
      createContentAccess({
        posts: [
          { id: "a", collection: "posts", data: {} },
          { id: "a", collection: "posts", data: {} },
        ],
      }),
    ).toThrow(
      new Error(
        'kamski content: collection "posts" has a duplicate entry id "a": entry ids are unique within a collection, so rename one entry',
      ),
    );
  });
});

describe("localized content access", () => {
  const noteSchema = v.object({ text: v.string() });
  const localizedCollections = defineCollections({
    authors: defineCollection({
      runtime: "server",
      type: "data",
      dir: "content/authors",
      localized: true,
      schema: authorSchema,
    }),
    notes: defineCollection({
      runtime: "server",
      type: "data",
      dir: "content/notes",
      schema: noteSchema,
    }),
    posts: defineCollection({
      runtime: "server",
      type: "content",
      trust: "author",
      dir: "content/posts",
      localized: true,
      schema: postSchema,
    }),
  });
  const data = {
    authors: [
      { id: "maya", locale: "en", collection: "authors", data: { name: "Maya" } },
      { id: "maya", locale: "ja", collection: "authors", data: { name: "まや" } },
    ],
    notes: [{ id: "plain", collection: "notes", data: { text: "plain" } }],
    posts: [
      {
        id: "hello",
        locale: "en",
        collection: "posts",
        data: { title: "Hello", author: { collection: "authors", id: "maya" } },
        body: "hi",
      },
      {
        id: "hello",
        locale: "ja",
        collection: "posts",
        data: { title: "こんにちは", author: { collection: "authors", id: "maya" } },
        body: "やあ",
      },
      {
        id: "only-en",
        locale: "en",
        collection: "posts",
        data: { title: "Only", author: { collection: "authors", id: "maya" } },
        body: "only",
      },
    ],
  };
  const options = { defaultLocale: "en", locales: ["en", "ja"] } as const;

  it("reads each locale version under the same id", () => {
    const content = createContentAccess<typeof localizedCollections>(data, options);
    expect(content.getCollection("posts").map((entry) => entry.id)).toEqual(["hello", "only-en"]);
    expect(content.getCollection("posts", "ja").map((entry) => entry.id)).toEqual(["hello"]);
    expect(content.getCollection("notes", "ja")).toHaveLength(1);
    expect(content.getEntry("posts", "hello", "ja")?.data.title).toBe("こんにちは");
    expect(content.getEntry("posts", "hello")?.data.title).toBe("Hello");
    expect(content.getEntry("posts", "only-en", "ja")).toBeUndefined();
    expect(content.getEntry("notes", "plain", "ja")?.id).toBe("plain");
    const post = content.getEntry("posts", "hello", "ja");
    if (post === undefined) {
      throw new Error("expected the ja post");
    }
    expect(content.resolveReference(post.data.author, "ja").data.name).toBe("まや");
    expect(() => content.getCollection("posts", "fr")).toThrow("unknown locale");
    expect(() => content.getEntry("posts", "hello", "fr")).toThrow("unknown locale");
  });

  it("falls back to the default locale version when declared", () => {
    const content = createContentAccess<typeof localizedCollections>(data, {
      ...options,
      missingContent: "fallback",
    });
    expect(content.getEntry("posts", "only-en", "ja")?.data.title).toBe("Only");
    expect(content.getCollection("posts", "ja").map((entry) => entry.id)).toEqual([
      "hello",
      "only-en",
    ]);
    expect(content.getCollection("posts", "en").map((entry) => entry.id)).toEqual([
      "hello",
      "only-en",
    ]);
  });

  it("serves localized data without locale options by first version", () => {
    const content = createContentAccess<typeof localizedCollections>(data);
    expect(content.getCollection("posts")).toHaveLength(3);
    expect(content.getEntry("posts", "hello")?.locale).toBe("en");
    expect(content.getEntry("notes", "plain")?.id).toBe("plain");
  });

  it("rejects duplicate localized entries and sorts merged fallbacks", () => {
    expect(() =>
      createContentAccess({
        posts: [
          { id: "a", locale: "en", collection: "posts", data: {} },
          { id: "a", locale: "en", collection: "posts", data: {} },
        ],
      }),
    ).toThrow(
      new Error(
        'kamski content: collection "posts" has a duplicate entry id "a" for locale en: entry ids are unique within a collection, so rename one entry',
      ),
    );
    const content = createContentAccess(
      {
        posts: [
          { id: "aaa", locale: "en", collection: "posts", data: {} },
          { id: "zzz", locale: "ja", collection: "posts", data: {} },
          { id: "zzz", locale: "en", collection: "posts", data: {} },
        ],
      },
      { ...options, missingContent: "fallback" },
    );
    expect(content.getCollection("posts", "ja").map((entry) => entry.id)).toEqual(["aaa", "zzz"]);
  });
});

describe("localized content selection", () => {
  const options = { defaultLocale: "en", locales: ["en", "ja"] } as const;

  it("prefers the locale-less entry and caches localized selections", () => {
    const content = createContentAccess<typeof collections>(
      {
        posts: [
          { id: "a", locale: "ja", collection: "posts", data: { title: "ja" } },
          { id: "a", collection: "posts", data: { title: "plain" } },
          { id: "b", locale: "en", collection: "posts", data: { title: "en" } },
        ],
      },
      options,
    );
    expect(content.getEntry("posts", "a")?.data.title).toBe("plain");
    const first = content.getCollection("posts", "ja");
    expect(first.map((entry) => entry.id)).toEqual(["a"]);
    expect(content.getCollection("posts", "ja")).toBe(first);
  });

  it("merges only default-locale fallbacks and keeps default order", () => {
    const content = createContentAccess(
      {
        posts: [
          { id: "zzz", locale: "en", collection: "posts", data: {} },
          { id: "aaa", locale: "en", collection: "posts", data: {} },
          { id: "mmm", locale: "ja", collection: "posts", data: {} },
          { id: "bbb", locale: "de", collection: "posts", data: {} },
        ],
      },
      { ...options, missingContent: "fallback" },
    );
    expect(content.getCollection("posts", "en").map((entry) => entry.id)).toEqual(["zzz", "aaa"]);
    expect(content.getCollection("posts", "ja").map((entry) => entry.id)).toEqual([
      "aaa",
      "mmm",
      "zzz",
    ]);
  });

  it("prefers the locale-less entry without a default locale", () => {
    const content = createContentAccess<typeof collections>({
      posts: [
        { id: "a", locale: "ja", collection: "posts", data: { title: "ja" } },
        { id: "a", collection: "posts", data: { title: "plain" } },
        { id: "b", locale: "en", collection: "posts", data: { title: "en" } },
      ],
    });
    expect(content.getEntry("posts", "a")?.data.title).toBe("plain");
  });

  it("rejects a non-string entry locale", () => {
    expect(() =>
      createContentAccess({ posts: [{ id: "a", locale: 3, collection: "posts", data: {} }] }),
    ).toThrow("string locale");
    expect(() =>
      createContentAccess({ posts: [{ id: "a", locale: "", collection: "posts", data: {} }] }),
    ).toThrow("string locale");
  });
});

describe("build-only collections", () => {
  it("names the runtime declaration when a build-only collection is read at request time", () => {
    const content = createContentAccess<typeof collections>(
      { authors: [{ id: "maya", collection: "authors", data: { name: "Maya" } }] },
      { buildOnly: ["posts"] },
    );
    const message =
      'kamski content: collection "posts" declares runtime: "build", so its entries exist only while building and are not in the server bundle: read it from static pages, feeds or other build-time code, or declare runtime: "server" to embed it for request-time access';
    expect(() => content.getCollection("posts")).toThrow(message);
    expect(() => content.getEntry("posts", "hello")).toThrow(message);
    expect(() => content.searchCollection("posts", "hello")).toThrow(message);
    expect(() => content.resolveReference({ collection: "posts", id: "hello" })).toThrow(message);
    expect(content.getCollection("authors")).toHaveLength(1);
  });

  it("serves a build-only collection while its entries are embedded for building", () => {
    const content = createContentAccess<typeof collections>(
      {
        posts: [
          {
            id: "hello",
            collection: "posts",
            data: { title: "Hello", author: { collection: "authors", id: "maya" } },
            body: "# Hello\n",
          },
        ],
      },
      { buildOnly: ["posts"] },
    );
    expect(content.getCollection("posts")).toHaveLength(1);
  });
});

describe("markdown html derivation", () => {
  it("renders html from the body on first access, caches it, and names a missing renderer", () => {
    let renders = 0;
    const data = { posts: [{ id: "a", collection: "posts", data: {}, body: "# A" }] };
    const content = createContentAccess<typeof collections>(data, {
      renderHtml: (body) => {
        renders += 1;
        return `<h1>${body.slice(2)}</h1>`;
      },
    });
    const post = content.getEntry("posts", "a");
    expect(renders).toBe(0);
    expect(post?.html).toBe("<h1>A</h1>");
    expect(post?.html).toBe("<h1>A</h1>");
    expect(renders).toBe(1);
    expect(JSON.stringify(post)).toContain('"html":"<h1>A</h1>"');
    const bare = createContentAccess<typeof collections>(data);
    expect(() => bare.getEntry("posts", "a")?.html).toThrow("no html renderer was provided");
  });
});
