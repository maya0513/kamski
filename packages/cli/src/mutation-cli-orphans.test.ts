import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { assertNoOrphanEndpointDeclarations } from "./build/endpoint-orphans.ts";
import { imageTransformerHash } from "./build/image-transformer-hash.ts";
import { appWith } from "./fixture.test-helpers.ts";
import { makeImageApp } from "./image.test-helpers.ts";

const DECLARATION = [
  'import { defineEndpoint } from "@kamski-js/backend";',
  "export default defineEndpoint({}, () => ({}));",
  "",
].join("\n");

async function check(
  files: Record<string, string>,
  endpointsFiles: readonly string[] = [],
): Promise<void> {
  const root = await appWith(files);
  await assertNoOrphanEndpointDeclarations({ config: resolveConfig(), endpointsFiles, root });
}

describe("endpoint orphan declaration forms", () => {
  it("follows template literal dynamic imports and namespace calls", async () => {
    await check(
      {
        "endpoints/echo.ts": "export const load = async () => import(`../server/echo.ts`);\n",
        "server/echo.ts": DECLARATION,
      },
      ["echo.ts"],
    );
    await expect(
      check({
        "server/echo.ts": [
          'import * as backend from "@kamski-js/backend";',
          "export default backend[`defineEndpoint`]({}, () => ({}));",
          "",
        ].join("\n"),
      }),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });

  it("does not follow assembled template dynamic imports", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts":
            "export const load = async (name: string) => import(`../server/" +
            "$" +
            "{name}.ts`);\n",
          "server/index.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/index.ts" (defineEndpoint)');
  });

  it("does not follow type-only imports to declarations", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import type { Shape } from "../server/echo.ts";\n',
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });

  it("ignores declaration names with extra letters", async () => {
    await check({
      "server/echo.ts": [
        'import { defineEndpointX, xdefineEndpoint } from "@kamski-js/backend";',
        "export const a = defineEndpointX({});",
        "export const b = xdefineEndpoint({});",
        "",
      ].join("\n"),
    });
  });

  it("keeps the parse failure as the cause for reachable modules", async () => {
    const failure = await check(
      {
        "endpoints/echo.ts": 'import "../server/helper.ts";\n',
        "server/helper.ts": "export const helper = ;\n",
      },
      ["echo.ts"],
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).cause).toBeInstanceOf(Error);
  });
});

describe("endpoint orphan resolution forms", () => {
  it("resolves script specifiers through later candidates", async () => {
    await check(
      {
        "endpoints/echo.ts": 'import "../server/helper.js";\n',
        "server/helper.js.ts": DECLARATION,
      },
      ["echo.ts"],
    );
    await check(
      {
        "endpoints/echo.ts": 'import "../server/lib.js";\n',
        "server/lib.js/index.tsx": DECLARATION,
      },
      ["echo.ts"],
    );
  });

  it("does not invent mapped or variant modules", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "../server/helper";\n',
          "server/hel.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/hel.ts" (defineEndpoint)');
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "../server/helper.mjs";\n',
          "server/helper.mjs": "export const helper = 1;\n",
          "server/helper..workers.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/helper..workers.ts" (defineEndpoint)');
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "../server/abcdefghij.ts";\n',
          "server/ab.ts": DECLARATION,
          "server/abcdefghij.ts": "export const helper = 1;\n",
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/ab.ts" (defineEndpoint)');
  });

  it("does not parse reachable non-code modules for imports", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "../server/data.json";\n',
          "server/data.json": 'import "./echo.ts";\n',
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });
});

describe("endpoint orphan package imports forms", () => {
  it("matches package import patterns at their exact length", async () => {
    await check(
      {
        "endpoints/echo.ts": 'export { default } from "#s/.ts";\n',
        "package.json": JSON.stringify({ imports: { "#s/*.ts": "./server/*.ts" } }),
        "server/.ts": DECLARATION,
      },
      ["echo.ts"],
    );
    await check(
      {
        "endpoints/echo.ts": 'export { default } from "#x";\n',
        "package.json": JSON.stringify({ imports: { "": "./server/*.ts" } }),
        "server/#x.ts": DECLARATION,
      },
      ["echo.ts"],
    );
  });

  it("does not match package import patterns that overlap themselves", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'export { default } from "#server/echo.ts";\n',
          "lib/index.ts": DECLARATION,
          "package.json": JSON.stringify({
            imports: { "#server/*/echo.ts": "./lib/*/index.ts" },
          }),
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"lib/index.ts" (defineEndpoint)');
  });

  it("tolerates invalid package imports while checking orphans", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'export { default } from "#server/echo";\n',
          "package.json": "{ invalid",
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });
});

describe("imageTransformerHash specifier forms", () => {
  it("treats a bare specifier as bare even when a file shares its name", async () => {
    const root = await makeImageApp({
      "helper.ts": "export const helper = 1;\n",
      "transformer.ts": 'import "helper.ts";\nexport const transformer = 1;\n',
    });
    const entry = join(root, "transformer.ts");
    const before = await imageTransformerHash(entry);
    await writeFile(join(root, "helper.ts"), "export const helper = 2;\n");
    expect(await imageTransformerHash(entry)).toBe(before);
  });

  it("does not parse non-code imports for further specifiers", async () => {
    const root = await makeImageApp({
      "data.txt": 'import "./leaf.ts";\n',
      "leaf.ts": "export const leaf = 1;\n",
      "transformer.ts": 'import "./data.txt";\nexport const transformer = 1;\n',
    });
    const entry = join(root, "transformer.ts");
    const before = await imageTransformerHash(entry);
    await writeFile(join(root, "leaf.ts"), "export const leaf = 2;\n");
    expect(await imageTransformerHash(entry)).toBe(before);
  });

  it("names a missing script specifier it cannot resolve", async () => {
    const root = await makeImageApp({
      "transformer.ts": 'import "./missing.js";\nexport const transformer = 1;\n',
    });
    await expect(imageTransformerHash(join(root, "transformer.ts"))).rejects.toThrow(
      '"./missing.js", which cannot be resolved for the cache key',
    );
  });

  it("terminates on a direct import cycle", async () => {
    const root = await makeImageApp({
      "helper.ts": 'import "./transformer.ts";\nexport const helper = 1;\n',
      "transformer.ts": 'import "./helper.ts";\nexport const transformer = 1;\n',
    });
    const entry = join(root, "transformer.ts");
    const before = await imageTransformerHash(entry);
    await writeFile(
      join(root, "helper.ts"),
      'import "./transformer.ts";\nexport const helper = 2;\n',
    );
    expect(await imageTransformerHash(entry)).not.toBe(before);
  });
});
