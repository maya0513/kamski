import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { imageTransformerHash } from "./build/image-transformer-hash.ts";
import { makeImageApp } from "./image.test-helpers.ts";

function digest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

async function hashOf(files: Record<string, string>, entry = "transformer.ts"): Promise<string> {
  const root = await makeImageApp(files);
  return imageTransformerHash(join(root, entry));
}

function bareSource(hidden: string): string {
  return `import "some-package/C:/nested";\nimport "C:foo";\nimport "1:/nested";\nimport ${JSON.stringify(hidden)};\nexport const transformer = 1;\n`;
}

describe("imageTransformerHash key format", () => {
  it("hashes sorted relative file lines followed by sorted bare specifier lines", async () => {
    const helper = 'import "node:path";\nexport const helper = 1;\n';
    const leaf = "export const leaf = 1;\n";
    const transformer =
      'import "../helper.ts";\nimport "./deep/leaf.ts";\nimport "some-package";\nimport "node:path";\nexport const transformer = 1;\n';
    const hash = await hashOf(
      { "helper.ts": helper, "sub/deep/leaf.ts": leaf, "sub/transformer.ts": transformer },
      "sub/transformer.ts",
    );
    expect(hash).toBe(
      digest(
        [
          `../helper.ts\0${digest(helper)}`,
          `deep/leaf.ts\0${digest(leaf)}`,
          `transformer.ts\0${digest(transformer)}`,
          "bare\0node:path",
          "bare\0some-package",
        ].join("\n"),
      ),
    );
  });
});

describe("imageTransformerHash resolution", () => {
  it("resolves an extensionless import by each supported extension", async () => {
    await Promise.all(
      [".ts", ".tsx", ".js", ".mjs", ".mts", ".json"].map(async (extension) => {
        const only = extension === ".json" ? '{"only":1}\n' : "export const only = 1;\n";
        const changed = extension === ".json" ? '{"only":2}\n' : "export const only = 2;\n";
        const root = await makeImageApp({
          [`only${extension}`]: only,
          "transformer.ts": 'import "./only";\nexport const transformer = 1;\n',
        });
        const entry = join(root, "transformer.ts");
        const before = await imageTransformerHash(entry);
        await writeFile(join(root, `only${extension}`), changed);
        expect(await imageTransformerHash(entry)).not.toBe(before);
      }),
    );
  });

  it("resolves a directory import by each supported index extension", async () => {
    await Promise.all(
      [".ts", ".tsx", ".js", ".mjs", ".mts", ".json"].map(async (extension) => {
        const index = extension === ".json" ? '{"index":1}\n' : "export const index = 1;\n";
        const changed = extension === ".json" ? '{"index":2}\n' : "export const index = 2;\n";
        const root = await makeImageApp({
          [`lib/index${extension}`]: index,
          "transformer.ts": 'import "./lib";\nexport const transformer = 1;\n',
        });
        const entry = join(root, "transformer.ts");
        const before = await imageTransformerHash(entry);
        await writeFile(join(root, "lib", `index${extension}`), changed);
        expect(await imageTransformerHash(entry)).not.toBe(before);
      }),
    );
  });

  it("does not treat a directory itself as the resolved file", async () => {
    const root = await makeImageApp({
      "thing.ts": "export const thing = 1;\n",
      "transformer.ts": 'import "./thing";\nexport const transformer = 1;\n',
    });
    await mkdir(join(root, "thing"));
    const entry = join(root, "transformer.ts");
    const before = await imageTransformerHash(entry);
    await writeFile(join(root, "thing.ts"), "export const thing = 2;\n");
    expect(await imageTransformerHash(entry)).not.toBe(before);
  });

  it("maps a .js specifier to the .ts file beside it", async () => {
    const root = await makeImageApp({
      "mapped.ts": "export const mapped = 1;\n",
      "transformer.ts": 'import "./mapped.js";\nexport const transformer = 1;\n',
    });
    const entry = join(root, "transformer.ts");
    const before = await imageTransformerHash(entry);
    await writeFile(join(root, "mapped.ts"), "export const mapped = 2;\n");
    expect(await imageTransformerHash(entry)).not.toBe(before);
  });

  it("does not invent a .ts file for an extensionless import that cannot resolve", async () => {
    await expect(
      hashOf({
        "miss.ts": "export const miss = 1;\n",
        "transformer.ts": 'import "./missing";\nexport const transformer = 1;\n',
      }),
    ).rejects.toThrow('"./missing"');
  });
});

describe("imageTransformerHash parsing", () => {
  it("follows imports from each parsed extension", async () => {
    await Promise.all(
      [".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".cjs", ".cts"].map(async (extension) => {
        const root = await makeImageApp({
          [`branch${extension}`]: 'import "./leaf.ts";\nexport const branch = 1;\n',
          "leaf.ts": "export const leaf = 1;\n",
          "transformer.ts": `import "./branch${extension}";\nexport const transformer = 1;\n`,
        });
        const entry = join(root, "transformer.ts");
        const before = await imageTransformerHash(entry);
        await writeFile(join(root, "leaf.ts"), "export const leaf = 2;\n");
        expect(await imageTransformerHash(entry)).not.toBe(before);
      }),
    );
  });

  it("rejects a dynamic import with a non-string literal specifier", async () => {
    await expect(
      hashOf({ "transformer.ts": "export const load = async () => import(123);\n" }),
    ).rejects.toThrow("string literal specifier");
    await expect(
      hashOf({
        "helper.ts": "export const helper = 1;\n",
        "transformer.ts": `export const load = async (name) => import(\`./\${name}.ts\`);\n`,
      }),
    ).rejects.toThrow("string literal specifier");
  });
});

describe("imageTransformerHash specifier forms", () => {
  it("treats drive-like package subpaths and other bare specifiers as bare", async () => {
    const root = await makeImageApp({ "transformer.ts": bareSource(".hidden-package") });
    const entry = join(root, "transformer.ts");
    const before = await imageTransformerHash(entry);
    await writeFile(entry, bareSource(".other-package"));
    expect(await imageTransformerHash(entry)).not.toBe(before);
  });

  it("names each unresolvable file specifier form", async () => {
    await Promise.all(
      [
        "./missing.ts",
        "../missing.ts",
        "/kamski-missing-transformer.ts",
        "file:///kamski-missing-transformer.ts",
        "C:/missing.ts",
        String.raw`C:\missing.ts`,
        "c:/missing.ts",
      ].map(async (specifier) => {
        await expect(
          hashOf({
            "transformer.ts": `import ${JSON.stringify(specifier)};\nexport const transformer = 1;\n`,
          }),
        ).rejects.toThrow(`"${specifier}"`);
      }),
    );
  });

  it("names a file URL it cannot convert to a path and keeps the cause", async () => {
    const failure = await hashOf({
      "transformer.ts": 'import "file:///%zz";\nexport const transformer = 1;\n',
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('"file:///%zz"');
    expect((failure as Error).message).toContain("transformer.ts");
    expect((failure as Error).cause).toBeInstanceOf(Error);
  });

  it("names a transitive import it cannot resolve and the file importing it", async () => {
    const failure = await hashOf({
      "helper.ts": 'import "./missing.ts";\nexport const helper = 1;\n',
      "transformer.ts": 'import "./helper.ts";\nexport const transformer = 1;\n',
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('"./missing.ts"');
    expect((failure as Error).message).toContain("helper.ts");
  });
});
