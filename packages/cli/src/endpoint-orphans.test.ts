import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { assertNoOrphanEndpointDeclarations } from "./build/endpoint-orphans.ts";
import { buildApp } from "./build/build.ts";
import { appWith } from "./fixture.test-helpers.ts";

const DECLARATION = [
  'import { defineEndpoint } from "@kamski-js/backend";',
  "export default defineEndpoint({}, () => ({}));",
  "",
].join("\n");

async function check(
  files: Record<string, string>,
  endpointsFiles: readonly string[] = [],
  config = resolveConfig(),
): Promise<void> {
  const root = await appWith(files);
  await assertNoOrphanEndpointDeclarations({ config, endpointsFiles, root });
}

describe("assertNoOrphanEndpointDeclarations", () => {
  it("rejects a declaration outside the endpoints directory", async () => {
    await expect(check({ "server/echo.ts": DECLARATION })).rejects.toThrow(
      'endpoint declarations that endpoint discovery cannot reach are not registered: "server/echo.ts" (defineEndpoint)',
    );
    await expect(check({ "server/echo.ts": DECLARATION })).rejects.toThrow(
      'move each declaration into "endpoints" as a ".ts" module, or import and re-export it from a module there',
    );
  });

  it("lists every orphan with the declaration names it calls", async () => {
    await expect(
      check({
        "features/billing.ts": [
          'import { defineLoginEndpoint, defineLogoutEndpoint } from "@kamski-js/auth";',
          "export const login = defineLoginEndpoint({});",
          "export const logout = defineLogoutEndpoint({});",
          "",
        ].join("\n"),
        "server/echo.ts": DECLARATION,
      }),
    ).rejects.toThrow(
      '"features/billing.ts" (defineLoginEndpoint, defineLogoutEndpoint), "server/echo.ts" (defineEndpoint)',
    );
  });

  it("detects aliased, string-named, namespace, and optional calls", async () => {
    await expect(
      check({
        "server/alias.ts": [
          'import { defineEndpoint as declare } from "@kamski-js/backend";',
          "export default declare?.({}, () => ({}));",
          "",
        ].join("\n"),
        "server/namespace.ts": [
          'import * as backend from "@kamski-js/backend";',
          "export const a = backend.defineEndpoint({}, () => ({}));",
          'export const b = backend["defineEndpoint"]({}, () => ({}));',
          "export const c = backend?.defineEndpoint({}, () => ({}));",
          "",
        ].join("\n"),
        "server/string-named.ts": [
          'import { "defineEndpoint" as declare } from "@kamski-js/backend";',
          "export default declare({}, () => ({}));",
          "",
        ].join("\n"),
      }),
    ).rejects.toThrow(
      '"server/alias.ts" (defineEndpoint), "server/namespace.ts" (defineEndpoint), "server/string-named.ts" (defineEndpoint)',
    );
  });

  it("rejects a declaration in the endpoints directory that discovery does not scan", async () => {
    await expect(check({ "endpoints/echo.tsx": DECLARATION })).rejects.toThrow(
      '"endpoints/echo.tsx" (defineEndpoint)',
    );
  });

  it("accepts a registered endpoint module", async () => {
    await check({ "endpoints/echo.ts": DECLARATION }, ["echo.ts"]);
  });

  it("accepts a declaration re-exported from an endpoint module", async () => {
    await check(
      {
        "endpoints/echo.ts": 'export { default } from "../server/echo.ts";\n',
        "server/echo.ts": DECLARATION,
      },
      ["echo.ts"],
    );
  });

  it("follows transitive, index, dynamic, and extension-mapped imports", async () => {
    await check(
      {
        "endpoints/echo.ts": [
          'import "../server/index.ts";',
          'export const load = async () => import("../server/lazy.js");',
          'export * from "../server/star.ts";',
          "",
        ].join("\n"),
        "server/echo.ts": DECLARATION,
        "server/index.ts": 'export { default } from "./echo.ts";\n',
        "server/lazy.ts": DECLARATION,
        "server/star.ts": DECLARATION,
      },
      ["echo.ts"],
    );
    await check(
      {
        "endpoints/echo.ts": 'export { default } from "../server";\n',
        "server/index.ts": DECLARATION,
      },
      ["echo.ts"],
    );
  });
});

describe("assertNoOrphanEndpointDeclarations reachability", () => {
  it("follows package imports mappings", async () => {
    await check(
      {
        "endpoints/auth.ts": 'export { default } from "#auth";\n',
        "endpoints/echo.ts": 'export { default } from "#server/echo";\n',
        "package.json": JSON.stringify({
          imports: { "#auth": "./server/auth.ts", "#server/*": "./server/*.ts" },
        }),
        "server/auth.ts": DECLARATION,
        "server/echo.ts": DECLARATION,
      },
      ["auth.ts", "echo.ts"],
    );
  });

  it("accepts the workers variant of a reachable module", async () => {
    await check(
      {
        "endpoints/echo.ts":
          'import { helper } from "../server/auth.ts";\nexport default helper;\n',
        "server/auth.ts": "export const helper = 1;\n",
        "server/auth.workers.ts": DECLARATION,
      },
      ["echo.ts"],
    );
  });

  it("accepts a directly imported workers variant and its base module", async () => {
    await check(
      {
        "endpoints/echo.ts": 'export { default } from "../server/auth.workers.ts";\n',
        "server/auth.ts": DECLARATION,
        "server/auth.workers.ts": DECLARATION,
      },
      ["echo.ts"],
    );
  });

  it("rejects an unreferenced workers variant declaration", async () => {
    await expect(
      check({
        "server/auth.ts": "export const helper = 1;\n",
        "server/auth.workers.ts": DECLARATION,
      }),
    ).rejects.toThrow('"server/auth.workers.ts" (defineEndpoint)');
  });

  it("ignores tests and skipped directories", async () => {
    await check({
      ".hidden/echo.ts": DECLARATION,
      "coverage/echo.ts": DECLARATION,
      "dist/echo.ts": DECLARATION,
      "node_modules/pkg/echo.ts": DECLARATION,
      "public/echo.ts": DECLARATION,
      "server/echo.spec.ts": DECLARATION,
      "server/echo.test-helpers.ts": DECLARATION,
      "server/echo.test.ts": DECLARATION,
      "server/tests/echo.ts": DECLARATION,
      "test/echo.ts": DECLARATION,
    });
  });

  it("uses the configured endpoints directory", async () => {
    const config = resolveConfig({ endpointsDir: "api" });
    await check({ "api/echo.ts": DECLARATION }, ["echo.ts"], config);
    await expect(check({ "endpoints/echo.ts": DECLARATION }, [], config)).rejects.toThrow(
      'scanning ".ts" modules in "api"',
    );
  });

  it("ignores imports that do not resolve to app modules", async () => {
    await check(
      {
        "endpoints/echo.ts": [
          'import { csv } from "@kamski-js/backend";',
          'import data from "../server/data.json";',
          'import "../server/missing.ts";',
          'import "#unmapped/echo";',
          "export const value = [csv, data];",
          "export const load = async (name: string) => import(name);",
          "",
        ].join("\n"),
        "server/data.json": "{}\n",
      },
      ["echo.ts"],
    );
  });

  it("accepts reachable non-code and script modules", async () => {
    await check(
      {
        "endpoints/echo.ts": 'import "../server/helper.js";\nimport "../server/data.json";\n',
        "server/data.json": "{}\n",
        "server/helper.js": "export const helper = 1;\n",
      },
      ["echo.ts"],
    );
  });

  it("fails the build for an orphan declaration", async () => {
    const root = await appWith({
      "package.json": JSON.stringify({ imports: { "#kamski/*": "./.kamski/*.ts" } }),
      "routes/index.tsx": "export default function Home() {\n  return <h1>home</h1>;\n}\n",
      "server/echo.ts": DECLARATION,
    });
    await expect(buildApp(root)).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });
});

describe("assertNoOrphanEndpointDeclarations parse failures", () => {
  it("rejects an unparseable module that mentions a declaration name", async () => {
    await expect(
      check({
        "server/echo.ts":
          'import { defineEndpoint } from "@kamski-js/backend";\nexport default defineEndpoint(;\n',
      }),
    ).rejects.toThrow(
      'the endpoint orphan check cannot parse "server/echo.ts" (mentions an endpoint declaration name): Unexpected token (2:30); fix the syntax error so the module can be checked for unregistered endpoint declarations, or move the file under a skipped directory such as "test/"',
    );
  });

  it("rejects an unparseable module reachable from a registered endpoint", async () => {
    await expect(
      check(
        {
          "endpoints/echo.ts": 'import "../server/helper.ts";\n',
          "server/helper.ts": "export const helper = ;\n",
        },
        ["echo.ts"],
      ),
    ).rejects.toThrow(
      'the endpoint orphan check cannot parse "server/helper.ts" (reachable from a registered endpoint module): Unexpected token (1:22); fix the syntax error',
    );
    await expect(check({ "endpoints/echo.ts": "export default ;\n" }, ["echo.ts"])).rejects.toThrow(
      'the endpoint orphan check cannot parse "endpoints/echo.ts" (reachable from a registered endpoint module)',
    );
  });

  it("parses generic arrows in plain TypeScript modules", async () => {
    await check(
      {
        "endpoints/echo.ts": 'import "../server/helper.ts";\n',
        "server/decl.ts": DECLARATION,
        "server/helper.ts": [
          'import "./decl.ts";',
          "export const serialize = <T>(work: () => Promise<T>): Promise<T> => work();",
          "",
        ].join("\n"),
      },
      ["echo.ts"],
    );
    await expect(
      check({
        "server/echo.ts": [
          'import { defineEndpoint } from "@kamski-js/backend";',
          "export const serialize = <T>(work: () => Promise<T>): Promise<T> => work();",
          "export default defineEndpoint({}, () => ({}));",
          "",
        ].join("\n"),
      }),
    ).rejects.toThrow('"server/echo.ts" (defineEndpoint)');
  });
});
