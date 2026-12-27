import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { imageTransformerHash } from "./build/image-transformer-hash.ts";
import { FAKE_TRANSFORMER, makeImageApp, runGenerate } from "./image.test-helpers.ts";

function countingTransformer(extra: string, marker: string): string {
  return `
import { appendFileSync } from "node:fs";
${extra}
function blank(width, height) {
  return { data: new Uint8ClampedArray(width * height * 4), height, width };
}
export const transformer = {
  async decode(data) {
    await Promise.resolve();
    const [width, height] = new TextDecoder().decode(data).split("x").map(Number);
    return blank(width, height);
  },
  async encode(image, format, quality) {
    await Promise.resolve();
    appendFileSync(new URL("./encode-count.txt", import.meta.url), "x");
    return new TextEncoder().encode(${marker} + ":" + format + ":" + image.width + ":q" + quality);
  },
  async resize(image, targetWidth) {
    await Promise.resolve();
    return blank(targetWidth, Math.max(1, Math.round((image.height * targetWidth) / image.width)));
  },
};
`;
}

async function makeCustomCacheApp(files: Record<string, string>): Promise<string> {
  const root = await makeImageApp({ ...files, "images/hero.png": "100x50" });
  await mkdir(join(root, "node_modules"), { recursive: true });
  return root;
}

function customConfig(): ReturnType<typeof resolveConfig> {
  return resolveConfig({ images: { transformer: "transformer.ts", widths: [50] } });
}

async function encodeCount(root: string): Promise<number> {
  const counter = join(root, "encode-count.txt");
  return existsSync(counter) ? (await readFile(counter, "utf8")).length : 0;
}

async function cacheEntries(root: string): Promise<string[]> {
  return readdir(join(root, "node_modules", ".cache", "kamski", "images"));
}

describe("generateImages with a custom transformer cache", () => {
  it("reuses cached variants and regenerates after the transformer changes", async () => {
    const root = await makeCustomCacheApp({
      "transformer.ts": countingTransformer("", '"enc"'),
    });
    const first = await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(4);
    expect(await cacheEntries(root)).toHaveLength(1);
    const second = await runGenerate(root, customConfig());
    expect(second.manifest).toEqual(first.manifest);
    expect(await encodeCount(root)).toBe(4);
    await writeFile(join(root, "transformer.ts"), countingTransformer("", '"enc2"'));
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(8);
    expect(await cacheEntries(root)).toHaveLength(2);
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(8);
  });

  it("regenerates after a transitive helper changes", async () => {
    const root = await makeCustomCacheApp({
      "helper.ts": 'export const marker = "one";\n',
      "transformer.ts": countingTransformer('import { marker } from "./helper.ts";', "marker"),
    });
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(4);
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(4);
    await writeFile(join(root, "helper.ts"), 'export const marker = "two";\n');
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(8);
    expect(await cacheEntries(root)).toHaveLength(2);
  });

  it("regenerates after a bare specifier changes", async () => {
    const root = await makeCustomCacheApp({
      "transformer.ts": countingTransformer('import "node:path";', '"enc"'),
    });
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(4);
    await writeFile(
      join(root, "transformer.ts"),
      countingTransformer('import "node:os";', '"enc"'),
    );
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(8);
    expect(await cacheEntries(root)).toHaveLength(2);
  });

  it("terminates on import cycles and still caches", async () => {
    const root = await makeCustomCacheApp({
      "a.ts": 'import { b } from "./b.ts";\nexport const a = () => b;\n',
      "b.ts": 'import { a } from "./a.ts";\nexport const b = () => a;\n',
      "transformer.ts": countingTransformer('import "./a.ts";', '"enc"'),
    });
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(4);
    await runGenerate(root, customConfig());
    expect(await encodeCount(root)).toBe(4);
    expect(await cacheEntries(root)).toHaveLength(1);
  });

  it("fails when a type-only import cannot be resolved for the cache key", async () => {
    const root = await makeCustomCacheApp({
      "transformer.ts": `import type { Missing } from "./missing.ts";\n${FAKE_TRANSFORMER}`,
    });
    const failure = await runGenerate(root, customConfig()).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('"./missing.ts"');
    expect((failure as Error).message).toContain("transformer.ts");
  });

  it("fails when a dynamic import has no string literal specifier", async () => {
    const root = await makeCustomCacheApp({
      "transformer.ts": `const load = async (name) => import(name);\nvoid load;\n${FAKE_TRANSFORMER}`,
    });
    const failure = await runGenerate(root, customConfig()).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("string literal specifier");
    expect((failure as Error).message).toContain("transformer.ts");
  });
});

async function makeGraphApp(): Promise<string> {
  const root = await makeImageApp({
    "a.ts": 'import { b } from "./b.ts";\nexport const a = () => b;\n',
    "abs.ts": "export const abs = 1;\n",
    "b.ts": 'import { a } from "./a.ts";\nexport const b = () => a;\n',
    "data.json": '{"value":1}\n',
    "exact.js": "export const exact = 1;\n",
    "exact.mjs": "export const exactMjs = 1;\n",
    "exact.mts": "export const exactMts = 1;\n",
    "exact.ts": "export const exactTs = 1;\n",
    "exact.tsx": "export const exactTsx = 1;\n",
    "fileurl.ts": "export const fileUrl = 1;\n",
    "helper.ts":
      'import { shared } from "./shared.ts";\nimport "./a.ts";\nexport const helper = shared;\n',
    "lazy.ts": "export const lazy = 1;\n",
    "lib/index.ts": "export const lib = 1;\n",
    "mapped.ts": "export const mapped = 1;\n",
    "notes.txt": 'import "./missing.ts"; {{{\n',
    "only-parent.ts": "export const onlyParent = 1;\n",
    "reexport.ts": 'import { shared } from "./shared.ts";\nexport const reexported = shared;\n',
    "shared.ts": "export const shared = 1;\n",
    "star.ts": "export const star = 1;\n",
    "transformer.ts": [
      'import "./helper";',
      'import "./lib";',
      'import "./mapped.js";',
      'import "./exact.js";',
      'import "./exact.mjs";',
      'import "./exact.mts";',
      'import "./exact.tsx";',
      'import data from "./data.json";',
      'import "./notes.txt";',
      'import "./sub/deep.ts";',
      'import type { Shape } from "./types.ts";',
      'import "node:path";',
      'import "some-package";',
      'import "#internal";',
      'export { reexported } from "./reexport.ts";',
      'export * from "./star.ts";',
      "export const local = data;",
      'export const load = async () => import("./lazy.ts");',
      'export type Loaded = import("./typeonly.ts").Loaded;',
      "export type Alias = Shape;",
      "",
    ].join("\n"),
    "typeonly.ts": "export interface Loaded { value: number }\n",
    "types.ts": "export interface Shape { value: number }\n",
  });
  const absolute = join(root, "abs.ts").split(sep).join("/");
  const fileUrl = pathToFileURL(join(root, "fileurl.ts")).href;
  await mkdir(join(root, "sub"), { recursive: true });
  await writeFile(
    join(root, "sub", "deep.ts"),
    `import "../helper.ts";\nimport "../only-parent.ts";\nimport ${JSON.stringify(absolute)};\nimport ${JSON.stringify(fileUrl)};\nexport const deep = 1;\n`,
  );
  return root;
}

describe("imageTransformerHash", () => {
  it("hashes the same graph to the same key in different roots", async () => {
    const files = {
      "helper.ts": "export const helper = 1;\n",
      "transformer.ts":
        'import "./helper.ts";\nimport "node:path";\nexport const transformer = 1;\n',
    };
    const [first, second] = await Promise.all([makeImageApp(files), makeImageApp(files)]);
    const [firstHash, secondHash] = await Promise.all([
      imageTransformerHash(join(first, "transformer.ts")),
      imageTransformerHash(join(second, "transformer.ts")),
    ]);
    expect(secondHash).toBe(firstHash);
  });

  it("follows the import graph and changes with every reachable file", async () => {
    const root = await makeGraphApp();
    const transformerPath = join(root, "transformer.ts");
    let hash = await imageTransformerHash(transformerPath);
    expect(await imageTransformerHash(transformerPath)).toBe(hash);
    const expectChange = async (file: string, content: string): Promise<void> => {
      await writeFile(join(root, file), content);
      const next = await imageTransformerHash(transformerPath);
      expect(next).not.toBe(hash);
      hash = next;
    };
    await expectChange(
      "helper.ts",
      'import { shared } from "./shared.ts";\nimport "./a.ts";\nexport const helper = shared + 1;\n',
    );
    await expectChange("types.ts", "export interface Shape { value: string }\n");
    await expectChange("data.json", '{"value":2}\n');
    await expectChange("notes.txt", 'import "./other-missing.ts"; changed {{{\n');
    await expectChange("shared.ts", "export const shared = 2;\n");
    await expectChange("a.ts", 'import { b } from "./b.ts";\nexport const a = () => b + 1;\n');
    await expectChange("b.ts", 'import { a } from "./a.ts";\nexport const b = () => a + 1;\n');
    await expectChange("abs.ts", "export const abs = 2;\n");
    await expectChange("fileurl.ts", "export const fileUrl = 2;\n");
    await expectChange("only-parent.ts", "export const onlyParent = 2;\n");
    await expectChange("lib/index.ts", "export const lib = 2;\n");
    await expectChange("mapped.ts", "export const mapped = 2;\n");
    await expectChange("exact.js", "export const exact = 2;\n");
    await expectChange("exact.mjs", "export const exactMjs = 2;\n");
    await expectChange("exact.mts", "export const exactMts = 2;\n");
    await expectChange("exact.tsx", "export const exactTsx = 2;\n");
    await expectChange(
      "reexport.ts",
      'import { shared } from "./shared.ts";\nexport const reexported = shared + 1;\n',
    );
    await expectChange("star.ts", "export const star = 2;\n");
    await expectChange("lazy.ts", "export const lazy = 2;\n");
    await expectChange("typeonly.ts", "export interface Loaded { value: string }\n");
    await expectChange("sub/deep.ts", "export const deep = 2;\n");
    await writeFile(join(root, "exact.ts"), "export const exactTs = 2;\n");
    expect(await imageTransformerHash(transformerPath)).toBe(hash);
    const source = await readFile(transformerPath, "utf8");
    await writeFile(transformerPath, source.replace('"some-package"', '"other-package"'));
    expect(await imageTransformerHash(transformerPath)).not.toBe(hash);
  });

  it("names the file and specifier it cannot resolve", async () => {
    const root = await makeImageApp({
      "transformer.ts": 'import "./missing.ts";\nexport const transformer = 1;\n',
    });
    await expect(imageTransformerHash(join(root, "transformer.ts"))).rejects.toThrow(
      '"./missing.ts"',
    );
    await expect(imageTransformerHash(join(root, "transformer.ts"))).rejects.toThrow(
      "transformer.ts",
    );
    const drive = await makeImageApp({
      "transformer.ts": 'import "C:/missing.ts";\nexport const transformer = 1;\n',
    });
    await expect(imageTransformerHash(join(drive, "transformer.ts"))).rejects.toThrow(
      '"C:/missing.ts"',
    );
  });

  it("rejects dynamic imports without a string literal specifier", async () => {
    const variable = await makeImageApp({
      "transformer.ts": "export const load = async (name) => import(name);\n",
    });
    await expect(imageTransformerHash(join(variable, "transformer.ts"))).rejects.toThrow(
      "string literal specifier",
    );
    const template = await makeImageApp({
      "helper.ts": "export const helper = 1;\n",
      "transformer.ts": "export const load = async () => import(`./helper.ts`);\n",
    });
    await expect(imageTransformerHash(join(template, "transformer.ts"))).rejects.toThrow(
      "string literal specifier",
    );
  });

  it("names a transformer file it cannot parse and keeps the cause", async () => {
    const root = await makeImageApp({
      "transformer.ts": "export const = ;\n",
    });
    const failure = await imageTransformerHash(join(root, "transformer.ts")).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("cannot parse");
    expect((failure as Error).message).toContain("transformer.ts");
    expect((failure as Error).cause).toBeInstanceOf(Error);
    expect(((failure as Error).cause as Error).message).not.toBe("");
  });
});
