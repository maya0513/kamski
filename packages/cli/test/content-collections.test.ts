import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { collectContentData } from "../src/build/content-collections.ts";
import {
  collectReferences,
  referenceCollectionsOf,
  schemaDescriptionOf,
} from "../src/build/content-validate.ts";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";

async function appWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-content-"));
  await Promise.all(
    Object.entries(files).map(async ([path, source]) => {
      const target = join(root, path);
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, source);
    }),
  );
  return root;
}

const authorSchema = v.object({ name: v.string() });
const tags = v.optional(v.array(v.string()));
const postSchema = v.object({
  title: v.string(),
  author: reference("authors"),
  tags,
});
const postsAndAuthors = defineCollections({
  authors: defineCollection({ type: "data", dir: "content/authors", schema: authorSchema }),
  posts: defineCollection({ type: "content", dir: "content/posts", schema: postSchema }),
});

describe("collectContentData", () => {
  it("collects markdown and data entries sorted by id with references intact", async () => {
    const root = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/authors/ren.json": '{"name": "Ren"}',
      "content/posts/b-post.md": "---\ntitle: B\nauthor: ren\n---\n# B\n",
      "content/posts/a.md": "---\ntitle: A0\nauthor: maya\n---\n# A0\n",
      "content/posts/a-b.md": "---\ntitle: AB\nauthor: maya\n---\n# AB\n",
      "content/posts/a-post.md":
        "---\ntitle: A\nauthor: maya\ntags:\n  - intro\n---\n# A\n\n<script>alert(1)</script>\n",
      "content/posts/nested/deep.md": "---\ntitle: Deep\nauthor: maya\n---\n# Deep\n",
      "content/posts/.hidden.md": "---\ntitle: Hidden\nauthor: maya\n---\n# Hidden\n",
    });
    const { content, contentDirs } = await collectContentData({
      root,
      declaration: postsAndAuthors,
    });
    expect(contentDirs).toEqual(["content/authors", "content/posts"]);
    expect(content.authors?.map((entry) => entry.id)).toEqual(["maya", "ren"]);
    expect(content.posts?.map((entry) => entry.id)).toEqual([
      "a",
      "a-b",
      "a-post",
      "b-post",
      "nested/deep",
    ]);
    expect(content.posts?.[2]?.data).toEqual({
      title: "A",
      author: { collection: "authors", id: "maya" },
      tags: ["intro"],
    });
    expect(content.posts?.[2]?.body).toContain("# A");
    expect(content.posts?.[2]?.html).toContain("<h1>A</h1>");
    expect(content.posts?.[2]?.html).not.toContain("<script>");
  });

  it("checks references from several collections against one target", async () => {
    const root = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
      "content/pages/about.md": "---\ntitle: About\nauthor: maya\n---\n# About\n",
    });
    const declaration = defineCollections({
      authors: defineCollection({ type: "data", dir: "content/authors", schema: authorSchema }),
      posts: defineCollection({ type: "content", dir: "content/posts", schema: postSchema }),
      pages: defineCollection({ type: "content", dir: "content/pages", schema: postSchema }),
    });
    const { content } = await collectContentData({ root, declaration });
    expect(content.pages?.map((entry) => entry.id)).toEqual(["about"]);
    expect(content.posts?.map((entry) => entry.id)).toEqual(["hello"]);
  });

  it("accepts an empty collection directory", async () => {
    const root = await appWith({ "content/authors/.keep": "" });
    const declaration = defineCollections({
      authors: defineCollection({
        type: "data",
        dir: "content/authors",
        schema: authorSchema,
      }),
    });
    const { content } = await collectContentData({ root, declaration });
    expect(content.authors).toEqual([]);
  });

  it("names missing and non-directory collection dirs", async () => {
    const root = await appWith({ "content/authors": "not a directory" });
    const authorsOnly = defineCollections({
      authors: defineCollection({ type: "data", dir: "content/authors", schema: authorSchema }),
    });
    await expect(collectContentData({ root, declaration: authorsOnly })).rejects.toThrow(
      'collection "authors" dir is not a directory: content/authors',
    );
    const empty = await appWith({ "content/authors/.keep": "" });
    await expect(collectContentData({ root: empty, declaration: postsAndAuthors })).rejects.toThrow(
      'collection "posts" dir does not exist: content/posts',
    );
  });

  it("rejects unsupported extensions and bad ids", async () => {
    const root = await appWith({
      "content/authors/maya.txt": "name: Maya\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root, declaration: postsAndAuthors })).rejects.toThrow(
      'content/authors/maya.txt has an unsupported extension: "data" collections read .json, .yaml, .yml files',
    );
    const badId = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/has space.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root: badId, declaration: postsAndAuthors })).rejects.toThrow(
      'produces the id "has space"',
    );
  });

  it("rejects duplicate ids across data extensions", async () => {
    const root = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/authors/maya.json": '{"name": "Maya"}',
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root, declaration: postsAndAuthors })).rejects.toThrow(
      'duplicate entry id "maya" from content/authors/maya.json and content/authors/maya.yaml',
    );
  });
});

describe("collectContentData validation", () => {
  it("reports schema failures with file and field", async () => {
    const root = await appWith({
      "content/authors/maya.yaml": "name: 42\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root, declaration: postsAndAuthors })).rejects.toThrow(
      /content\/authors\/maya\.yaml: name: /u,
    );
    const missing = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/hello.md": "---\nauthor: maya\n---\n# H\n",
    });
    await expect(
      collectContentData({ root: missing, declaration: postsAndAuthors }),
    ).rejects.toThrow(/content\/posts\/hello\.md: title: /u);
  });

  it("rejects unknown fields in frontmatter and data", async () => {
    const root = await appWith({
      "content/authors/maya.yaml": "name: Maya\nnickname: m\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root, declaration: postsAndAuthors })).rejects.toThrow(
      'content/authors/maya.yaml: nickname: unknown field "nickname"',
    );
    const nested = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\ntitel: typo\n---\n# H\n",
    });
    await expect(
      collectContentData({ root: nested, declaration: postsAndAuthors }),
    ).rejects.toThrow('unknown field "titel"');
  });

  it("rejects references to undeclared collections and missing entries", async () => {
    const undeclaredSchema = v.object({ title: v.string(), author: reference("people") });
    const undeclared = defineCollections({
      posts: defineCollection({
        type: "content",
        dir: "content/posts",
        schema: undeclaredSchema,
      }),
    });
    const root = await appWith({
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root, declaration: undeclared })).rejects.toThrow(
      'collection "posts" references undeclared collection "people"',
    );
    const missing = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: ghost\n---\n# H\n",
    });
    await expect(
      collectContentData({ root: missing, declaration: postsAndAuthors }),
    ).rejects.toThrow('content/posts/hello.md: author references collection "authors" id "ghost"');
  });

  it("rejects invalid JSON and invalid YAML with the file named", async () => {
    const root = await appWith({
      "content/authors/maya.json": "{nope",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    const failure: unknown = await collectContentData({
      root,
      declaration: postsAndAuthors,
    }).catch((error: unknown) => error);
    expect(failure instanceof Error ? failure.message : "").toContain(
      "content/authors/maya.json is not valid JSON",
    );
    expect(failure instanceof Error ? failure.cause : undefined).toBeInstanceOf(SyntaxError);
    const yaml = await appWith({
      "content/authors/maya.yaml": "name: [Maya]\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root: yaml, declaration: postsAndAuthors })).rejects.toThrow(
      "content/authors/maya.yaml line 1",
    );
  });
});

describe("reference shapes", () => {
  it("checks references inside arrays, optionals, and unions", async () => {
    const reviewers = v.array(reference("authors"));
    const editor = v.optional(reference("authors"));
    const credit = v.union([v.literal("staff"), reference("authors")]);
    const reviewSchema = v.object({ title: v.string(), reviewers, editor, credit });
    const declaration = defineCollections({
      authors: defineCollection({
        type: "data",
        dir: "content/authors",
        schema: authorSchema,
      }),
      posts: defineCollection({
        type: "content",
        dir: "content/posts",
        schema: reviewSchema,
      }),
    });
    const root = await appWith({
      "content/authors/maya.yml": "name: Maya\n",
      "content/authors/ren.yaml": "name: Ren\n",
      "content/posts/hello.md":
        "---\ntitle: H\nreviewers:\n  - maya\n  - ren\ncredit: maya\n---\n# H\n",
      "content/posts/staff.md":
        "---\ntitle: S\nreviewers:\n  - maya\neditor: ren\ncredit: staff\n---\n# S\n",
    });
    const { content } = await collectContentData({ root, declaration });
    expect(content.posts?.[0]?.data.reviewers).toEqual([
      { collection: "authors", id: "maya" },
      { collection: "authors", id: "ren" },
    ]);
    const broken = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/hello.md":
        "---\ntitle: H\nreviewers:\n  - maya\n  - ghost\ncredit: staff\n---\n# H\n",
    });
    await expect(collectContentData({ root: broken, declaration })).rejects.toThrow(
      'reviewers[1] references collection "authors" id "ghost"',
    );
  });

  it("walks every description kind when collecting reference targets", async () => {
    const kindsSchema = v.object({
      title: v.string(),
      count: v.number(),
      draft: v.boolean(),
      note: v.null(),
      kind: v.literal("post"),
      score: v.coerce.number(),
      flag: v.coerce.boolean(),
    });
    const declaration = defineCollections({
      posts: defineCollection({
        type: "content",
        dir: "content/posts",
        schema: kindsSchema,
      }),
    });
    const root = await appWith({
      "content/posts/hello.md":
        '---\ntitle: H\ncount: 1\ndraft: false\nnote: null\nkind: post\nscore: "3"\nflag: "true"\n---\n# H\n',
    });
    const { content } = await collectContentData({ root, declaration });
    expect(content.posts?.[0]?.data).toEqual({
      title: "H",
      count: 1,
      draft: false,
      note: null,
      kind: "post",
      score: 3,
      flag: true,
    });
  });
});

describe("reference collection walking", () => {
  it("collects reference targets from unions and nothing without a description", () => {
    expect(referenceCollectionsOf(undefined)).toEqual([]);
    const choice = schemaDescriptionOf(v.union([v.literal("staff"), reference("authors")]));
    expect(referenceCollectionsOf(choice)).toEqual(["authors"]);
  });

  it("keeps distinct references collected through union options", () => {
    const byAuthor = v.object({ author: reference("authors") }),
      byEditor = v.object({ editor: reference("authors") }),
      choice = schemaDescriptionOf(v.union([byAuthor, byEditor]));
    expect(
      collectReferences(choice, {
        author: { collection: "authors", id: "maya" },
        editor: { collection: "authors", id: "ren" },
      }),
    ).toEqual([
      { collection: "authors", id: "maya", path: ["author"] },
      { collection: "authors", id: "ren", path: ["editor"] },
    ]);
  });

  it("deduplicates a union reference without dropping earlier references", () => {
    const credit = v.union([reference("authors"), reference("authors")]),
      schema = schemaDescriptionOf(v.object({ author: reference("authors"), credit }));
    expect(
      collectReferences(schema, {
        author: { collection: "authors", id: "maya" },
        credit: { collection: "authors", id: "ren" },
      }),
    ).toEqual([
      { collection: "authors", id: "maya", path: ["author"] },
      { collection: "authors", id: "ren", path: ["credit"] },
    ]);
  });
});

describe("collectContentData reference targets", () => {
  it("checks each reference against its own target collection", async () => {
    const schema = v.object({
      title: v.string(),
      author: reference("authors"),
      editor: reference("editors"),
    });
    const declaration = defineCollections({
      authors: defineCollection({ type: "data", dir: "content/authors", schema: authorSchema }),
      editors: defineCollection({ type: "data", dir: "content/editors", schema: authorSchema }),
      posts: defineCollection({ type: "content", dir: "content/posts", schema }),
    });
    const root = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/editors/ren.yaml": "name: Ren\n",
      "content/posts/hello.md": "---\ntitle: H\nauthor: maya\neditor: ren\n---\n# H\n",
    });
    const { content } = await collectContentData({ root, declaration });
    expect(content.posts?.[0]?.data).toEqual({
      title: "H",
      author: { collection: "authors", id: "maya" },
      editor: { collection: "editors", id: "ren" },
    });
  });

  it("rejects a bad id segment below a good directory", async () => {
    const root = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/nested/has space.md": "---\ntitle: H\nauthor: maya\n---\n# H\n",
    });
    await expect(collectContentData({ root, declaration: postsAndAuthors })).rejects.toThrow(
      'produces the id "nested/has space"',
    );
  });

  it("walks optional and array descriptions for reference targets", () => {
    const optional = schemaDescriptionOf(v.optional(reference("authors"))),
      list = schemaDescriptionOf(v.array(reference("authors")));
    expect(referenceCollectionsOf(optional)).toEqual(["authors"]);
    expect(referenceCollectionsOf(list)).toEqual(["authors"]);
    expect(collectReferences(optional, { collection: "authors", id: "maya" })).toEqual([
      { collection: "authors", id: "maya", path: [] },
    ]);
    const direct = schemaDescriptionOf(reference("authors"));
    expect(collectReferences(direct, { collection: "editors", id: "maya" })).toEqual([]);
  });
});

describe("collectContentData drafts and search declarations", () => {
  const declaration = defineCollections({
    posts: defineCollection({
      type: "content",
      dir: "content/posts",
      draft: "draft",
      schema: v.object({ draft: v.boolean(), title: v.string() }),
      search: ["title", "body"],
    }),
  });

  it("excludes drafts from a normal collection and marks them in preview", async () => {
    const root = await appWith({
      "content/posts/live.md": "---\ntitle: Live\ndraft: false\n---\n# Live\n",
      "content/posts/wip.md": "---\ntitle: Wip\ndraft: true\n---\n# Wip\n",
    });
    const normal = await collectContentData({ root, declaration });
    expect(normal.content.posts?.map((entry) => entry.id)).toEqual(["live"]);
    const preview = await collectContentData({ preview: true, root, declaration });
    expect(preview.content.posts?.map((entry) => [entry.id, entry.draft])).toEqual([
      ["live", undefined],
      ["wip", true],
    ]);
  });

  it("rejects a draft field that is not boolean in the schema output", async () => {
    const root = await appWith({
      "content/posts/live.md": "---\ntitle: Live\ndraft: false\n---\n# Live\n",
    });
    const bad = defineCollections({
      posts: defineCollection({
        type: "content",
        dir: "content/posts",
        draft: "title",
        schema: v.object({ draft: v.boolean(), title: v.string() }),
      }),
    });
    await expect(collectContentData({ root, declaration: bad })).rejects.toThrow(
      'draft field "title" must be a boolean',
    );
  });

  it("rejects search fields that name no data field", async () => {
    const root = await appWith({
      "content/posts/live.md": "---\ntitle: Live\ndraft: false\n---\n# Live\n",
    });
    const bad = defineCollections({
      posts: defineCollection({
        type: "content",
        dir: "content/posts",
        schema: v.object({ draft: v.boolean(), title: v.string() }),
        search: ["summary"],
      }),
    });
    await expect(collectContentData({ root, declaration: bad })).rejects.toThrow(
      'search field "summary" is not a data field',
    );
  });
});
