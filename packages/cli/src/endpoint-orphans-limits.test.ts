import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { assertNoOrphanEndpointDeclarations } from "./build/endpoint-orphans.ts";
import { appWith } from "./fixture.test-helpers.ts";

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

describe("endpoint orphan detection limits", () => {
  it("does not detect a declaration function re-exported through a local module", async () => {
    await check({
      "server/barrel.ts": 'export { defineEndpoint } from "@kamski-js/backend";\n',
      "server/echo.ts": [
        'import { defineEndpoint } from "./barrel.ts";',
        "export default defineEndpoint({}, () => ({}));",
        "",
      ].join("\n"),
    });
  });

  it("does not detect aliases, destructuring, or dynamic imports of the declaration function", async () => {
    await check({
      "server/alias.ts": [
        'import { defineEndpoint } from "@kamski-js/backend";',
        "const declare = defineEndpoint;",
        "export default declare({}, () => ({}));",
        "",
      ].join("\n"),
      "server/dynamic.ts": [
        "export const load = async () => {",
        '  const { defineEndpoint } = await import("@kamski-js/backend");',
        "  return defineEndpoint({}, () => ({}));",
        "};",
        "",
      ].join("\n"),
      "server/namespace.ts": [
        'import * as backend from "@kamski-js/backend";',
        "const { defineEndpoint } = backend;",
        "export default defineEndpoint({}, () => ({}));",
        "",
      ].join("\n"),
    });
  });

  it("does not flag imported names that are never called as declarations", async () => {
    await check({
      "server/echo.ts": [
        'import backend, { csv, defineEndpoint } from "@kamski-js/backend";',
        'import { helper } from "./helper.ts";',
        "const local = { defineEndpoint: (value: unknown) => value };",
        "export const values = [backend, csv, defineEndpoint, helper];",
        "export const a = local.defineEndpoint({});",
        "export const b = helper();",
        "export const c = (() => 1)();",
        "export const d = helper().defineEndpoint({});",
        "export const e = local[helper]({});",
        "",
      ].join("\n"),
      "server/helper.ts": "export const helper = () => ({ defineEndpoint: (v: unknown) => v });\n",
    });
  });

  it("does not flag a local function that shares the declaration name", async () => {
    await check({
      "server/echo.ts": [
        "function defineEndpoint(value: unknown) {",
        "  return value;",
        "}",
        "export default defineEndpoint({});",
        "",
      ].join("\n"),
    });
  });

  it("does not flag an unparseable module", async () => {
    await check({
      "server/echo.ts":
        'import { defineEndpoint } from "@kamski-js/backend";\nexport default defineEndpoint(;\n',
    });
  });
});

describe("endpoint orphan detection limits continued", () => {
  it("accepts a reachable module even when its declaration is not re-exported", async () => {
    await check(
      {
        "endpoints/echo.ts":
          'import { helper } from "../server/decl.ts";\nexport default helper;\n',
        "server/decl.ts": [
          'import { defineEndpoint } from "@kamski-js/backend";',
          "export const helper = 1;",
          "export const unused = defineEndpoint({}, () => ({}));",
          "",
        ].join("\n"),
      },
      ["echo.ts"],
    );
  });

  it("does not follow non-relative aliases outside package imports", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'export { default } from "@/server/echo.ts";\n',
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });

  it("tolerates missing, invalid, and unusable package imports", async () => {
    await expect(check({ "server/echo.ts": DECLARATION })).rejects.toThrow("server/echo.ts");
    await expect(check({ "package.json": "{", "server/echo.ts": DECLARATION })).rejects.toThrow(
      "server/echo.ts",
    );
    await expect(
      check({
        "package.json": JSON.stringify({ imports: ["#server/*"] }),
        "server/echo.ts": DECLARATION,
      }),
    ).rejects.toThrow("server/echo.ts");
    await expect(check({ "package.json": "[]", "server/echo.ts": DECLARATION })).rejects.toThrow(
      "server/echo.ts",
    );
    await expect(
      check(
        {
          "endpoints/echo.ts": 'export { default } from "#server/echo";\n',
          "package.json": JSON.stringify({
            imports: { "#other": 1, "#server/*": "server/*.ts" },
          }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow("server/echo.ts");
  });

  it("does not resolve package import patterns that do not match", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": [
            'import "#server/echo";',
            'import "#exact";',
            'import "#suffix/other";',
            "",
          ].join("\n"),
          "package.json": JSON.stringify({
            imports: {
              "#exact": "server/echo.ts",
              "#server/*": "./lib/*.ts",
              "#suffix/*.ts": "./server/*.ts",
            },
          }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow("server/echo.ts");
  });

  it("resolves package import patterns with a suffix", async () => {
    await check(
      {
        "endpoints/echo.ts": 'export { default } from "#server/echo.ts";\n',
        "package.json": JSON.stringify({ imports: { "#server/*.ts": "./server/*.ts" } }),
        "server/echo.ts": DECLARATION,
      },
      ["echo.ts"],
    );
  });
});
