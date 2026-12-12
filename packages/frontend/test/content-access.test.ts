import { v } from "@kamski-js/backend";
import { describe, expect, it } from "vite-plus/test";
import { createContentAccess } from "../src/content/access.ts";
import { defineCollection, defineCollections, reference } from "../src/content/declare.ts";

const authorSchema = v.object({ name: v.string() });
const postSchema = v.object({ title: v.string(), author: reference("authors") });
const collections = defineCollections({
  authors: defineCollection({ type: "data", dir: "content/authors", schema: authorSchema }),
  posts: defineCollection({ type: "content", dir: "content/posts", schema: postSchema }),
});

function access() {
  return createContentAccess<typeof collections>({
    authors: [{ id: "maya", collection: "authors", data: { name: "Maya" } }],
    posts: [
      {
        id: "hello",
        collection: "posts",
        data: { title: "Hello", author: { collection: "authors", id: "maya" } },
        body: "# Hello\n",
        html: "<h1>Hello</h1>\n",
      },
    ],
  });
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
    ).toThrow("unknown key: extra");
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
        posts: [{ id: "a", collection: "posts", data: {}, body: "x" }],
      }),
    ).toThrow("must carry body and html strings together");
    expect(() =>
      createContentAccess({
        posts: [{ id: "a", collection: "posts", data: {}, body: 1, html: "x" }],
      }),
    ).toThrow("must carry body and html strings together");
    expect(() =>
      createContentAccess({
        posts: [{ id: "a", collection: "posts", data: {}, html: "x" }],
      }),
    ).toThrow("must carry body and html strings together");
    expect(() =>
      createContentAccess({
        posts: [{ id: "a", collection: "posts", data: {}, body: "x", html: 1 }],
      }),
    ).toThrow("must carry body and html strings together");
    expect(() =>
      createContentAccess({
        posts: [
          { id: "a", collection: "posts", data: {} },
          { id: "a", collection: "posts", data: {} },
        ],
      }),
    ).toThrow("duplicate entry id: a");
  });
});
