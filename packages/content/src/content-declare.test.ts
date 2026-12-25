import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  assertCollectionDefinition,
  assertCollectionName,
  assertCollectionsDeclaration,
  assertCollectionsModule,
  defineCollection,
  defineCollections,
  isSchemaLike,
  normalizeCollectionDir,
  reference,
} from "./declare.ts";

describe("defineCollection", () => {
  it("normalizes the dir and keeps type and schema", () => {
    const schema = v.object({ title: v.string() });
    const definition = defineCollection({
      runtime: "server",
      type: "content",
      trust: "author",
      dir: "./content/posts/",
      schema,
    });
    expect(definition).toEqual({
      type: "content",
      runtime: "server",
      trust: "author",
      dir: "content/posts",
      schema,
    });
  });

  it("requires the author-trust declaration on markdown collections", () => {
    const schema = v.object({ title: v.string() });
    expect(() =>
      assertCollectionDefinition("collection", { type: "content", dir: "x", schema }),
    ).toThrow(
      new TypeError(
        'kamski content: collection must declare trust: "author": markdown content is author-trusted, and the declaration states that trust',
      ),
    );
    expect(() =>
      assertCollectionDefinition("collection", {
        type: "content",
        trust: "reader",
        dir: "x",
        schema,
      }),
    ).toThrow('trust must be "author"');
    expect(() =>
      assertCollectionDefinition("collection", { type: "data", trust: "author", dir: "x", schema }),
    ).toThrow("trust applies only to markdown content collections");
  });

  it("requires the runtime declaration naming where entries are embedded", () => {
    const schema = v.object({ title: v.string() });
    expect(defineCollection({ runtime: "build", type: "data", dir: "data", schema }).runtime).toBe(
      "build",
    );
    expect(() =>
      assertCollectionDefinition("collection", { type: "data", dir: "x", schema }),
    ).toThrow(
      new TypeError(
        'kamski content: collection must declare runtime: "build" or "server": a "build" collection is embedded only while building, for static pages, feeds, the sitemap and OG images, and stays out of the server bundle; a "server" collection is embedded in the server bundle for request-time access',
      ),
    );
    expect(() =>
      assertCollectionDefinition("collection", {
        type: "data",
        runtime: "client",
        dir: "x",
        schema,
      }),
    ).toThrow('kamski content: collection runtime must be "build" or "server": "client"');
    expect(() =>
      assertCollectionDefinition("collection", { type: "data", runtime: 3, dir: "x", schema }),
    ).toThrow(TypeError);
  });

  it("accepts a Standard Schema validator", () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => ({ value }),
      },
    };
    expect(defineCollection({ runtime: "server", type: "data", dir: "data", schema }).schema).toBe(
      schema,
    );
    expect(isSchemaLike(schema)).toBe(true);
  });

  it("rejects unknown keys, bad types, and non-schema values", () => {
    const schema = v.object({ title: v.string() });
    expect(() =>
      assertCollectionDefinition("collection", {
        type: "content",
        trust: "author",
        dir: "x",
        schema,
        extra: 1,
      }),
    ).toThrow('kamski content: collection has an unknown key "extra": known keys are');
    expect(() =>
      assertCollectionDefinition("collection", { type: "page", dir: "x", schema }),
    ).toThrow('type must be "content" or "data"');
    expect(() =>
      defineCollection({ runtime: "server", type: "page", dir: "x", schema } as never),
    ).toThrow('kamski content: collection type must be "content" or "data": "page"');
    expect(() =>
      assertCollectionDefinition("collection", { type: "data", dir: "x", schema: {} }),
    ).toThrow("schema must be a v.* schema or a Standard Schema validator");
    expect(() => assertCollectionDefinition("collection", "nope")).toThrow(
      "must be a collection definition object",
    );
    expect(isSchemaLike(null)).toBe(false);
    expect(isSchemaLike(42)).toBe(false);
    expect(isSchemaLike({ "~standard": { version: 2, vendor: "x", validate: () => ({}) } })).toBe(
      false,
    );
    expect(isSchemaLike({ "~standard": { version: 1, vendor: 3, validate: () => ({}) } })).toBe(
      false,
    );
    expect(isSchemaLike({ "~standard": { version: 1, vendor: "x" } })).toBe(false);
    const callable = Object.assign(() => ({}), {
      "~standard": { version: 1, vendor: "x", validate: () => ({}) },
    });
    expect(isSchemaLike(callable)).toBe(true);
  });
});

describe("normalizeCollectionDir", () => {
  it("rejects empty, absolute, escaping, and reserved dirs", () => {
    expect(() => normalizeCollectionDir("collection", "")).toThrow("non-empty string");
    expect(() => normalizeCollectionDir("collection", 42)).toThrow("non-empty string");
    expect(() => normalizeCollectionDir("collection", "/abs")).toThrow("relative path");
    expect(() => normalizeCollectionDir("collection", String.raw`a\b`)).toThrow("relative path");
    expect(() => normalizeCollectionDir("collection", "C:/abs")).toThrow("relative path");
    expect(() => normalizeCollectionDir("collection", "../up")).toThrow('".." segments');
    expect(() => normalizeCollectionDir("collection", "./")).toThrow("must not be empty");
    expect(() => normalizeCollectionDir("collection", ".kamski/content")).toThrow(
      "must not be inside .kamski",
    );
    expect(() => normalizeCollectionDir("collection", "node_modules/x")).toThrow(
      "must not be inside node_modules",
    );
    expect(() => normalizeCollectionDir("collection", ".git/x")).toThrow("must not be inside .git");
    expect(normalizeCollectionDir("collection", "a/./b//c")).toBe("a/b/c");
    expect(normalizeCollectionDir("collection", "content/a:b")).toBe("content/a:b");
  });
});

describe("defineCollections", () => {
  it("returns normalized definitions keyed by name", () => {
    const schema = v.object({ title: v.string() });
    const collections = defineCollections({
      posts: {
        type: "content",
        runtime: "build",
        trust: "author",
        dir: "./content/posts/",
        schema,
      },
    });
    expect(collections.posts.dir).toBe("content/posts");
  });

  it("rejects non-object declarations and bad names", () => {
    expect(() => assertCollectionsDeclaration(null)).toThrow("must default-export");
    expect(() => assertCollectionsDeclaration([])).toThrow("must default-export");
    expect(() =>
      assertCollectionsDeclaration({
        "1bad": { type: "data", runtime: "server", dir: "x", schema: v.object({}) },
      }),
    ).toThrow("kamski content: collection name must be a collection name");
    expect(() => {
      assertCollectionName("has space", "collection name");
    }).toThrow("must be a collection name");
    expect(() => {
      assertCollectionName("ok-name_1", "collection name");
    }).not.toThrow();
  });

  it("reads the declaration from a loaded module namespace", () => {
    const declaration = defineCollections({
      posts: {
        type: "content",
        runtime: "build",
        trust: "author",
        dir: "content/posts",
        schema: v.object({}),
      },
    });
    expect(assertCollectionsModule({ default: declaration })).toEqual(declaration);
    expect(() => assertCollectionsModule(null)).toThrow("must default-export");
    expect(() => assertCollectionsModule([])).toThrow("must default-export");
    expect(() => assertCollectionsModule({})).toThrow("must default-export");
  });
});

describe("reference", () => {
  it("turns an id string into a typed reference value", () => {
    const schema = reference("authors");
    expect(schema.description).toEqual({ kind: "reference", collection: "authors" });
    expect(schema.run("maya")).toEqual({ ok: true, value: { collection: "authors", id: "maya" } });
    expect(schema["~standard"].validate("maya")).toEqual({
      value: { collection: "authors", id: "maya" },
    });
  });

  it("rejects empty and non-string ids with the field in the message", () => {
    const schema = reference("authors");
    const empty = schema.runAt("", ["author"]);
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.issues[0]?.code).toBe("not_a_reference");
      expect(empty.issues[0]?.message).toContain("author");
      expect(empty.issues[0]?.path).toEqual(["author"]);
    }
    const root = schema.run(42);
    expect(root.ok).toBe(false);
    if (!root.ok) {
      expect(root.issues[0]?.message).toBe(
        "value must be the id of an entry in the authors collection",
      );
      expect(root.issues[0]?.params).toEqual({ collection: "authors", field: "value" });
    }
  });

  it("rejects a bad target collection name at declaration time", () => {
    expect(() => reference("1bad")).toThrow("reference target must be a collection name");
  });

  it("composes inside v.object, v.optional, and v.array", () => {
    const reviewers = v.optional(v.array(reference("authors")));
    const schema = v.object({
      author: reference("authors"),
      reviewers,
    });
    expect(schema.run({ author: "maya", reviewers: ["ren"] })).toEqual({
      ok: true,
      value: {
        author: { collection: "authors", id: "maya" },
        reviewers: [{ collection: "authors", id: "ren" }],
      },
    });
  });
});

describe("defineCollections error labels", () => {
  it("names the collection whose definition is malformed", () => {
    expect(() =>
      defineCollections({
        posts: { type: "page" as never, runtime: "server", dir: "x", schema: v.object({}) },
      }),
    ).toThrow('kamski content: collection "posts" type must be "content" or "data"');
  });
});

describe("localized collections", () => {
  it("keeps the localized flag and rejects non-boolean values", () => {
    const schema = v.object({ title: v.string() });
    expect(
      defineCollection({
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "posts",
        schema,
        localized: true,
      }),
    ).toEqual({
      type: "content",
      runtime: "server",
      trust: "author",
      dir: "posts",
      schema,
      localized: true,
    });
    expect(
      defineCollection({
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "posts",
        schema,
        localized: false,
      }),
    ).toEqual({
      type: "content",
      runtime: "server",
      trust: "author",
      dir: "posts",
      schema,
    });
    expect(() =>
      assertCollectionDefinition("collection", {
        type: "content",
        trust: "author",
        dir: "posts",
        schema,
        localized: "yes",
      }),
    ).toThrow("localized must be a boolean");
  });
});
