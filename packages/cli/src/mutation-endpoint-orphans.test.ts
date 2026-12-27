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

describe("endpoint orphan resolution edges", () => {
  it("resolves extensionless imports to every code extension", async () => {
    await check(
      {
        "endpoints/a.ts": 'import "../server/a";\n',
        "endpoints/b.ts": 'import "../server/b";\n',
        "endpoints/c.ts": 'import "../server/c";\n',
        "endpoints/d.ts": 'import "../server/d";\n',
        "endpoints/e.ts": 'import "../server/e";\n',
        "endpoints/f.ts": 'import "../server/f";\n',
        "endpoints/g.ts": 'import "../server/g";\n',
        "server/a.tsx": DECLARATION,
        "server/b.js": DECLARATION,
        "server/c.jsx": DECLARATION,
        "server/d.mts": DECLARATION,
        "server/e.mjs": DECLARATION,
        "server/f.cts": DECLARATION,
        "server/g.cjs": DECLARATION,
      },
      ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts", "g.ts"],
    );
  });

  it("maps script extensions to their TypeScript counterparts", async () => {
    await check(
      {
        "endpoints/a.ts": 'import "../server/echo.jsx";\n',
        "endpoints/b.ts": 'import "../server/lazy.mjs";\n',
        "endpoints/c.ts": 'import "../server/old.cjs";\n',
        "server/echo.tsx": DECLARATION,
        "server/lazy.mts": DECLARATION,
        "server/old.cts": DECLARATION,
      },
      ["a.ts", "b.ts", "c.ts"],
    );
  });

  it("only replaces the trailing script extension", async () => {
    await check(
      {
        "endpoints/a.ts": 'import "../server.js/echo.js";\n',
        "endpoints/b.ts": 'import "../server.jsx/echo.jsx";\n',
        "endpoints/c.ts": 'import "../server.mjs/echo.mjs";\n',
        "endpoints/d.ts": 'import "../server.cjs/echo.cjs";\n',
        "server.cjs/echo.cts": DECLARATION,
        "server.js/echo.ts": DECLARATION,
        "server.jsx/echo.tsx": DECLARATION,
        "server.mjs/echo.mts": DECLARATION,
      },
      ["a.ts", "b.ts", "c.ts", "d.ts"],
    );
  });

  it("only replaces the trailing workers variant marker", async () => {
    await check(
      {
        "endpoints/a.ts": 'import "../x.ts/auth.ts";\n',
        "endpoints/b.ts": 'import "../x.workers.ts/auth.workers.ts";\n',
        "endpoints/c.ts": 'import "../server/auth.workers.tsx.ts";\n',
        "server/auth.workers.tsx.ts": "export const helper = 1;\n",
        "server/auth.workers.tsx.workers.ts": DECLARATION,
        "x.ts/auth.ts": "export const helper = 1;\n",
        "x.ts/auth.workers.ts": DECLARATION,
        "x.workers.ts/auth.ts": DECLARATION,
        "x.workers.ts/auth.workers.ts": "export const helper = 1;\n",
      },
      ["a.ts", "b.ts", "c.ts"],
    );
  });

  it("does not parse reachable JSON as a module", async () => {
    await check(
      {
        "endpoints/echo.ts": 'import "../server/data.json";\n',
        "server/data.json": '{"value": 1}\n',
      },
      ["echo.ts"],
    );
  });
});

describe("endpoint orphan package imports edges", () => {
  it("does not resolve package import patterns that do not match", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "#other/echo.ts";\n',
          "package.json": JSON.stringify({ imports: { "#server/*.ts": "./server/*.ts" } }),
          "server/cho.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/cho.ts" (defineEndpoint)');
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "#server/echo.js";\n',
          "package.json": JSON.stringify({ imports: { "#server/*.ts": "./server/*.ts" } }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "#server/echo";\n',
          "package.json": JSON.stringify({ imports: { "#server/*": "abserver/*.ts" } }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "#server/anything";\n',
          "package.json": JSON.stringify({ imports: { "#server/*": "./server/echo.ts" } }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });

  it("does not resolve exact package imports without a relative target", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "#exact";\n',
          "package.json": JSON.stringify({ imports: { "#exact": "abserver/echo.ts" } }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "server/echo";\n',
          "package.json": JSON.stringify({ imports: { "server/echo": "./server/echo.ts" } }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "#server/echo";\n',
          "package.json": JSON.stringify({ imports: { "#server/echo": 1 } }),
          "server/echo.ts": DECLARATION,
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });
});

describe("endpoint orphan scan edges", () => {
  it("ignores declarations in nested skipped directories", async () => {
    await check({
      "server/dist/echo.ts": DECLARATION,
      "server/public/echo.ts": DECLARATION,
      "server/test/echo.ts": DECLARATION,
      "server/tests/echo.ts": DECLARATION,
    });
  });

  it("only treats a trailing code extension as a module", async () => {
    await check({ "server/echo.ts.bak": DECLARATION });
    await expect(check({ "server/echo.test.foo.ts": DECLARATION })).rejects.toThrow(
      '"server/echo.test.foo.ts" (defineEndpoint)',
    );
  });

  it("detects each namespace member call form on its own", async () => {
    const namespace = 'import * as backend from "@kamski-js/backend";\n';
    await expect(
      check({
        "server/computed.ts": `${namespace}export const a = backend["defineEndpoint"]({}, () => ({}));\n`,
        "server/dot.ts": `${namespace}export const a = backend.defineEndpoint({}, () => ({}));\n`,
        "server/optional-computed.ts": `${namespace}export const a = backend?.["defineEndpoint"]({}, () => ({}));\n`,
        "server/optional.ts": `${namespace}export const a = backend?.defineEndpoint({}, () => ({}));\n`,
      }),
    ).rejects.toThrow(
      '"server/computed.ts" (defineEndpoint), "server/dot.ts" (defineEndpoint), "server/optional-computed.ts" (defineEndpoint), "server/optional.ts" (defineEndpoint)',
    );
  });
});

describe("endpoint orphan parse dialect edges", () => {
  it("parses decorators with JSX and with generic arrows", async () => {
    await expect(
      check({
        "server/echo.tsx": [
          'import { defineEndpoint } from "@kamski-js/backend";',
          "const dec = (value: unknown) => value;",
          "@dec export class Holder {",
          "  render() {",
          "    return <div />;",
          "  }",
          "}",
          "export default defineEndpoint({}, () => ({}));",
          "",
        ].join("\n"),
      }),
    ).rejects.toThrow('"server/echo.tsx" (defineEndpoint)');
    await expect(
      check({
        "server/echo.ts": [
          'import { defineEndpoint } from "@kamski-js/backend";',
          "const dec = (value: unknown) => value;",
          "@dec export class Holder {}",
          "export const id = <T>(value: T): T => value;",
          "export default defineEndpoint({}, () => ({}));",
          "",
        ].join("\n"),
      }),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });

  it("reports the parse failure of the dialect the extension names", async () => {
    const genericBroken = [
      'import { defineEndpoint } from "@kamski-js/backend";',
      "export const id = <T>(value: T): T => value + ;",
      "",
    ].join("\n");
    await expect(check({ "server/echo.ts": genericBroken })).rejects.toThrow(
      'cannot parse "server/echo.ts" (mentions an endpoint declaration name): Unexpected token (2:46)',
    );
    await expect(check({ "server/echo.tsx.ts": genericBroken })).rejects.toThrow(
      'cannot parse "server/echo.tsx.ts" (mentions an endpoint declaration name): Unexpected token (2:46)',
    );
    await expect(
      check({
        "server/echo.tsx": [
          'import { defineEndpoint } from "@kamski-js/backend";',
          "export const n = <number>1 + ;",
          "export default defineEndpoint({}, () => ({}));",
          "",
        ].join("\n"),
      }),
    ).rejects.toThrow("Did you mean `{'>'}` or `&gt;`? (3:38)");
  });

  it("keeps the parser failure as the error cause", async () => {
    let failure: unknown = undefined;
    try {
      await check({
        "server/echo.ts":
          'import { defineEndpoint } from "@kamski-js/backend";\nexport default defineEndpoint(;\n',
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure instanceof Error ? failure.cause : undefined)).toContain(
      "Unexpected token (2:30)",
    );
  });
});
