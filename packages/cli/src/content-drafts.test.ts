import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { collectContentData } from "./build/content-collections.ts";
import { defineCollection, defineCollections } from "@kamski-js/content";
import { appWith } from "./fixture.test-helpers.ts";

const postSchema = v.object({ draft: v.boolean(), title: v.string() });

describe("collectContentData drafts and search declarations", () => {
  const declaration = defineCollections({
    posts: defineCollection({
      runtime: "server",
      type: "content",
      trust: "author",
      dir: "content/posts",
      draft: "draft",
      schema: postSchema,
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
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "content/posts",
        draft: "title",
        schema: postSchema,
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
        runtime: "server",
        type: "content",
        trust: "author",
        dir: "content/posts",
        schema: postSchema,
        search: ["summary"],
      }),
    });
    await expect(collectContentData({ root, declaration: bad })).rejects.toThrow(
      'search field "summary" is not a data field',
    );
  });
});
