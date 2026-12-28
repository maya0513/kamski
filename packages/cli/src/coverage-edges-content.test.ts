import { symlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { v } from "@kamski-js/validation";
import { defineCollection, defineCollections, reference } from "@kamski-js/content";
import { collectContentData } from "./build/content-collections.ts";
import { applyDraftAndSearch, contentModuleSource } from "./build/content-module.ts";
import {
  collectReferences,
  schemaDescriptionOf,
  validateEntryData,
} from "./build/content-validate.ts";
import { assertNoOrphanEndpointDeclarations } from "./build/endpoint-orphans.ts";
import { appWith } from "./fixture.test-helpers.ts";

const optionalTitle = v.object({ title: v.optional(v.string()) });

function postsCollection(schema: unknown = optionalTitle, extra: Record<string, unknown> = {}) {
  return defineCollection({
    dir: "content/posts",
    runtime: "server",
    schema,
    trust: "author",
    type: "content",
    ...extra,
  } as never);
}

describe("content edge branches", () => {
  it("collects entries without frontmatter, with empty frontmatter, and past symlinks", async () => {
    const root = await appWith({
      "content/posts/empty.md": "---\n\n---\nbody\n",
      "content/posts/plain.md": "# Plain\n",
      "content/posts/tail.md": "---\ntitle: Tail\n---",
      "content/posts/unterminated.md": "---\ntitle: Open\n# Body\n",
    });
    await symlink(join(root, "content/posts/plain.md"), join(root, "content/posts/link.md"));
    const { content } = await collectContentData({
      declaration: defineCollections({ posts: postsCollection() }) as never,
      root,
    });
    expect(content.posts?.map((entry) => entry.id)).toEqual([
      "empty",
      "plain",
      "tail",
      "unterminated",
    ]);
    expect(content.posts?.[0]?.body).toBe("body\n");
    expect(content.posts?.[2]?.body).toBe("");
    expect(content.posts?.[2]?.data).toEqual({ title: "Tail" });
  });

  it("allows self references and names nested localized data references", async () => {
    const parentRef = reference("posts");
    const selfSchema = v.object({ parent: v.optional(parentRef) });
    const root = await appWith({
      "content/posts/a.md": "---\nparent: a\n---\n# A\n",
    });
    const selfDeclaration = defineCollections({ posts: postsCollection(selfSchema) });
    await expect(
      collectContentData({ declaration: selfDeclaration as never, root }),
    ).resolves.toBeDefined();

    const authorRef = reference("authors");
    const editorSchema = v.object({ author: authorRef });
    const authorSchema = v.object({ editors: v.array(editorSchema) });
    const localized = await appWith({
      "content/authors/maya.yaml": "name: Maya\n",
      "content/posts/hello.en.yaml": "editors:\n  - author: missing\n",
    });
    const nameSchema = v.object({ name: v.string() });
    const declaration = defineCollections({
      authors: defineCollection({
        dir: "content/authors",
        runtime: "server",
        schema: nameSchema,
        type: "data",
      }),
      posts: defineCollection({
        dir: "content/posts",
        localized: true,
        runtime: "server",
        schema: authorSchema,
        type: "data",
      } as never),
    });
    await expect(
      collectContentData({
        declaration: declaration as never,
        i18n: { defaultLocale: "en", locales: ["en", "ja"] },
        root: localized,
      }),
    ).rejects.toThrow("content/posts/hello.en: editors[0].author references");
  });

  it("rejects body search on data collections and emits missing-content options", () => {
    expect(() => {
      applyDraftAndSearch(
        {
          definition: { search: ["body"], type: "data" } as never,
          entries: [],
          name: "authors",
        },
        false,
      );
    }).toThrow('search field "body" belongs to content collections only');
    expect(
      contentModuleSource({
        content: {},
        i18n: { defaultLocale: "en", locales: ["en"], missingContent: "notFound" },
      }),
    ).toContain('"missingContent":"notFound"');
  });
});

describe("content edge branches 2", () => {
  it("collects references past absent optional values", () => {
    const schema = v.object({ author: v.optional(reference("authors")) });
    expect(collectReferences(schemaDescriptionOf(schema), {})).toEqual([]);
    expect(collectReferences(schemaDescriptionOf(schema), { author: undefined })).toEqual([]);
  });

  it("normalizes odd validation issues and output prototypes", () => {
    const odd = {
      "~standard": {
        validate: () => ({ issues: [42, { message: 42 }] }),
        vendor: "test",
        version: 1 as const,
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: odd, value: {} }),
    ).toThrow("a.md: 42");
    const primitive = {
      "~standard": {
        validate: () => ({ value: "nope" }),
        vendor: "test",
        version: 1 as const,
      },
    };
    expect(() =>
      validateEntryData({ collection: "posts", file: "a.md", schema: primitive, value: {} }),
    ).toThrow("entry data must be an object");
    const nullPrototype = {
      "~standard": {
        validate: () => ({ value: Object.assign(Object.create(null), { title: "x" }) }),
        vendor: "test",
        version: 1 as const,
      },
    };
    expect(
      validateEntryData({ collection: "posts", file: "a.md", schema: nullPrototype, value: {} }),
    ).toEqual({ title: "x" });
  });
});

describe("endpoint orphan edge branches", () => {
  it("accepts a missing root and missing endpoint files", async () => {
    await expect(
      assertNoOrphanEndpointDeclarations({
        config: resolveConfig(),
        endpointsFiles: ["missing.ts", "README"],
        root: "/nonexistent-kamski-root",
      }),
    ).resolves.toBeUndefined();
  });

  it("follows template dynamic imports and script-extension mapping", async () => {
    const root = await appWith({
      "endpoints/echo.ts": [
        'import { defineEndpoint } from "@kamski-js/backend";',
        "export const load = async () => import(`../server/helper.js`);",
        ["export const other = async (name: string) => import(`../server/$", "{name}.ts`);"].join(
          "",
        ),
        "export default defineEndpoint({}, () => ({}));",
        "",
      ].join("\n"),
      "server/helper.ts": [
        'import { defineEndpoint } from "@kamski-js/backend";',
        "export const helper = defineEndpoint({}, () => ({}));",
        "export const sparse = [1, , 3];",
        "",
      ].join("\n"),
    });
    await expect(
      assertNoOrphanEndpointDeclarations({
        config: resolveConfig(),
        endpointsFiles: ["echo.ts"],
        root,
      }),
    ).resolves.toBeUndefined();
  });

  it("marks workers variants and their bases reachable", async () => {
    const declaration = [
      'import { defineEndpoint } from "@kamski-js/backend";',
      "export default defineEndpoint({}, () => ({}));",
      "",
    ].join("\n");
    const root = await appWith({
      "endpoints/echo.ts": 'export { default } from "../server/echo.ts";\n',
      "server/echo.ts": declaration,
      "server/echo.workers.ts": declaration,
      "server/only.workers.ts": declaration,
    });
    await expect(
      assertNoOrphanEndpointDeclarations({
        config: resolveConfig(),
        endpointsFiles: ["echo.ts"],
        root,
      }),
    ).rejects.toThrow('"server/only.workers.ts" (defineEndpoint)');
    const variantRoot = await appWith({
      "endpoints/echo.ts": 'export { default } from "../server/echo.workers.ts";\n',
      "server/echo.ts": declaration,
      "server/echo.workers.ts": declaration,
    });
    await expect(
      assertNoOrphanEndpointDeclarations({
        config: resolveConfig(),
        endpointsFiles: ["echo.ts"],
        root: variantRoot,
      }),
    ).resolves.toBeUndefined();
  });
});
