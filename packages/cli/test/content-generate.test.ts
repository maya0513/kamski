import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { contentModuleSource, generateContentModule } from "../src/build/content-collections.ts";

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

describe("contentModuleSource and generateContentModule", () => {
  it("generates a typed access module from collected data", () => {
    const source = contentModuleSource({
      content: {
        posts: [
          { id: "hello", collection: "posts", data: { title: "Hello" }, body: "b", html: "h" },
        ],
      },
    });
    expect(source).toContain('import type collections from "../kamski.content.ts";');
    expect(source).toContain("createContentAccess<typeof collections>");
    expect(source).toContain('"title":"Hello"');
    expect(source).toContain("export const getCollection = access.getCollection;");
    expect(source).toContain("// kamski build が生成するコンテンツアクセス。手で編集しないこと。");
    expect(source).toContain(
      "export type Entry<Name extends CollectionName> = CollectionEntry<typeof collections, Name>;",
    );
  });

  it("generates an empty access module without a declaration file", async () => {
    const root = await appWith({});
    const workDir = join(root, ".kamski");
    const result = await generateContentModule({
      root,
      workDir,
      alias: [],
      buildBundle: async () => {
        throw new Error("must not bundle");
      },
    });
    expect(result.contentDirs).toEqual([]);
    const source = await readFile(join(workDir, "content.ts"), "utf8");
    expect(source).toContain("Record<string, never>");
    const empty = contentModuleSource({ content: null });
    expect(empty).toContain("createContentAccess<Collections>({})");
    expect(empty).toContain("// kamski build が生成するコンテンツアクセス。手で編集しないこと。");
    expect(empty).toContain('import { createContentAccess } from "@kamski-js/content/internal";');
    expect(empty).toContain(
      'import type { CollectionEntry, CollectionNameOf } from "@kamski-js/content";',
    );
    expect(empty).toContain("export type CollectionName = CollectionNameOf<Collections>;");
    expect(empty).toContain(
      "export type Entry<Name extends CollectionName> = CollectionEntry<Collections, Name>;",
    );
  });

  it("bundles the declaration and writes validated data", async () => {
    const root = await appWith({
      "kamski.content.ts": "export default {};\n",
      "data/notes/one.json": '{"title":"One"}',
    });
    const workDir = join(root, ".kamski");
    const result = await generateContentModule({
      root,
      workDir,
      alias: [],
      buildBundle: async (entry, outDir) => {
        expect(outDir).toBe(join(workDir, "internal", "content-discovery"));
        expect(await readFile(entry, "utf8")).toBe(
          `import declaration from ${JSON.stringify(join(root, "kamski.content.ts").split("\\").join("/"))};\n` +
            "export default declaration;\n",
        );
        await mkdir(outDir, { recursive: true });
        await writeFile(
          join(outDir, "entry-content.js"),
          [
            "export default {",
            "  notes: {",
            '    type: "data",',
            '    dir: "data/notes",',
            '    search: ["title"],',
            "    schema: {",
            '      "~standard": {',
            "        version: 1,",
            '        vendor: "test",',
            "        validate: (value) => ({ value }),",
            "      },",
            "    },",
            "  },",
            "};",
            "",
          ].join("\n"),
        );
      },
    });
    expect(result.contentDirs).toEqual(["data/notes"]);
    const source = await readFile(join(workDir, "content.ts"), "utf8");
    expect(source).toContain('"title":"One"');
  });

  it("rejects a declaration file without a collections default export", async () => {
    const root = await appWith({ "kamski.content.ts": "export default {};\n" });
    await expect(
      generateContentModule({
        root,
        workDir: join(root, ".kamski"),
        alias: [],
        buildBundle: async (_entry, outDir) => {
          await mkdir(outDir, { recursive: true });
          await writeFile(join(outDir, "entry-content.js"), "export const other = 1;\n");
        },
      }),
    ).rejects.toThrow("must default-export");
  });
});
