import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import {
  assertAccessDeclared,
  buildRouteTable,
  createRouteEntries,
  discoverEndpoints,
  routeTableData,
  routeTableSource,
  type RouteTableEntry,
} from "./build/discovery.ts";
import { createDispatcher, defineEndpoint, defineRequirement, type Endpoint } from "./index.ts";
import { v } from "@kamski-js/validation";
import { parsePath } from "@kamski-js/core";

const restSegments = v.array(v.string());
const here = dirname(fileURLToPath(import.meta.url)),
  fixtures = (name: string): string => join(here, "fixtures", name);

describe("parsePath", () => {
  it("parses root, static and param segments and ignores trailing slashes", () => {
    expect(parsePath("/")).toEqual([]);
    expect(parsePath("/users")).toEqual([{ kind: "static", value: "users" }]);
    expect(parsePath("/users/")).toEqual([{ kind: "static", value: "users" }]);
    expect(parsePath("/users/[id]/posts")).toEqual([
      { kind: "static", value: "users" },
      { kind: "param", name: "id" },
      { kind: "static", value: "posts" },
    ]);
  });

  it("parses rest segments at the end of a path", () => {
    expect(parsePath("/files/[...path]")).toEqual([
      { kind: "static", value: "files" },
      { kind: "rest", name: "path" },
    ]);
    expect(parsePath("/[...all]")).toEqual([{ kind: "rest", name: "all" }]);
  });

  it("rejects rest segments that are not last or are malformed", () => {
    expect(() => parsePath("/[...a]/x")).toThrow("must be the last segment");
    expect(() => parsePath("/[...1bad]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[...a-b]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[...]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[id]/[...id]")).toThrow("appears more than once");
    expect(() => parsePath("/[...foo")).toThrow("is malformed");
  });

  it("rejects malformed paths", () => {
    expect(() => parsePath("users")).toThrow("must start with");
    expect(() => parsePath("/[1bad]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[a-b]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[]")).toThrow("must start with a letter or underscore");
    expect(() => parsePath("/[id]/[id]")).toThrow("appears more than once");
    expect(() => parsePath("/foo[bar]")).toThrow("is malformed");
    expect(() => parsePath("/[id")).toThrow("is malformed");
  });
});

describe("discoverEndpoints", () => {
  it("collects declarations in file order and skips files without a default export", async () => {
    const discovered = await discoverEndpoints(fixtures("endpoints-basic"));
    expect(discovered.map((found) => found.file)).toEqual(["get-user.ts", "health.ts"]);
    const health = discovered.find((found) => found.file === "health.ts"),
      getUser = discovered.find((found) => found.file === "get-user.ts");
    expect(health?.endpoint.method).toBe("GET");
    expect(health?.endpoint.path).toBe("/health");
    expect(health?.endpoint.access.kind).toBe("public");
    expect(getUser?.endpoint.path).toBe("/users/[id]");
    expect(getUser?.endpoint.access.kind).toBe("required");
  });

  it("recurses into subdirectories", async () => {
    const discovered = await discoverEndpoints(fixtures("endpoints-nested"));
    expect(discovered.map((found) => found.file)).toEqual(["sub/deep.ts"]);
    expect(discovered[0]?.endpoint.path).toBe("/deep");
  });

  it("rejects a default export that is not an endpoint", async () => {
    await expect(discoverEndpoints(fixtures("endpoints-bad"))).rejects.toThrow(
      "not-endpoint.ts must default-export the result of defineEndpoint(...)",
    );
  });

  it("rejects a missing directory", async () => {
    await expect(discoverEndpoints(fixtures("does-not-exist"))).rejects.toThrow();
  });

  it("ignores files that are not TypeScript modules", async () => {
    const discovered = await discoverEndpoints(fixtures("endpoints-mixed"));
    expect(discovered.map((found) => found.file)).toEqual(["hello.ts"]);
    expect(discovered[0]?.endpoint.path).toBe("/mixed");
  });
});

describe("routeTableData and the access check", () => {
  it("builds sorted table data from declarations, static segments first", async () => {
    const entries = routeTableData(await discoverEndpoints(fixtures("endpoints-basic")));
    expect(entries.map((entry) => `${entry.method} ${entry.path} ${entry.auth}`)).toEqual([
      "GET /health public",
      "GET /users/[id] required",
    ]);
    expect(entries[0]?.segments).toEqual([{ kind: "static", value: "health" }]);
    expect(() => {
      assertAccessDeclared(entries);
    }).not.toThrow();
  });

  it("rejects duplicate routes even when discovered from different files", async () => {
    const discovered = await discoverEndpoints(fixtures("endpoints-dup"));
    expect(discovered).toHaveLength(2);
    expect(() => routeTableData(discovered)).toThrow("duplicate route: GET /same");
  });

  it("treats routes that differ only in a static segment value as distinct", async () => {
    const entries = routeTableData(await discoverEndpoints(fixtures("endpoints-distinct")));
    expect(entries.map((entry) => entry.path).toSorted()).toEqual(["/a/b", "/a/c", "/a=b"]);
  });

  it("keeps an already sorted table in the same order", async () => {
    const entries = routeTableData(await discoverEndpoints(fixtures("endpoints-order")));
    expect(entries.map((entry) => entry.path)).toEqual([
      "/a/b/c",
      "/a/b",
      "/a/[x]/c",
      "/a/[x]",
      "/c",
    ]);
  });

  it("treats a param route and a rest route on the same prefix as distinct, params first", () => {
    const output = v.object({ ok: v.boolean() });
    const param = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ name: v.string() }) },
        method: "GET",
        output,
        path: "/files/[name]",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const rest = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ path: restSegments }) },
        method: "GET",
        output,
        path: "/files/[...path]",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const entries = routeTableData([
      { endpoint: rest, file: "rest.ts" },
      { endpoint: param, file: "param.ts" },
    ]);
    expect(entries.map((entry) => entry.path)).toEqual(["/files/[name]", "/files/[...path]"]);
  });

  it("treats the root route and a single param route as distinct", () => {
    const output = v.object({ ok: v.boolean() });
    const root = defineEndpoint(
      { auth: "public", method: "GET", output, path: "/" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const param = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ name: v.string() }) },
        method: "GET",
        output,
        path: "/[name]",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const entries = routeTableData([
      { endpoint: param, file: "param.ts" },
      { endpoint: root, file: "root.ts" },
    ]);
    expect(entries.map((entry) => entry.path).toSorted()).toEqual(["/", "/[name]"]);
  });
});

describe("routeTableData route identity and access check", () => {
  it("treats the root route and a rest-only route as distinct", () => {
    const output = v.object({ ok: v.boolean() });
    const root = defineEndpoint(
      { auth: "public", method: "GET", output, path: "/" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const rest = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ all: restSegments }) },
        method: "GET",
        output,
        path: "/[...all]",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const entries = routeTableData([
      { endpoint: rest, file: "rest.ts" },
      { endpoint: root, file: "root.ts" },
    ]);
    expect(entries.map((entry) => entry.path).toSorted()).toEqual(["/", "/[...all]"]);
  });

  it("orders routes segment by segment, so a deeper static route precedes a longer value", () => {
    const output = v.object({ ok: v.boolean() });
    const deeper = defineEndpoint(
      { auth: "public", method: "GET", output, path: "/x/A" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const longer = defineEndpoint(
      { auth: "public", method: "GET", output, path: "/xA" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const entries = routeTableData([
      { endpoint: longer, file: "longer.ts" },
      { endpoint: deeper, file: "deeper.ts" },
    ]);
    expect(entries.map((entry) => entry.path)).toEqual(["/x/A", "/xA"]);
  });

  it("routeTableData rejects an endpoint whose params do not match its path", () => {
    const ep = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ id: v.string() }) },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/users/[id]",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const forged = { ...ep, input: {} } as unknown as Endpoint;
    expect(() => routeTableData([{ endpoint: forged, file: "get-user.ts" }])).toThrow(
      "endpoint GET /users/[id] (get-user.ts) does not declare its path parameters in input.params: id",
    );
  });

  it("routeTableData rejects a required declaration with an empty requires list", () => {
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/x" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const forged = { ...ep, access: { kind: "required", requires: [] } } as unknown as Endpoint;
    expect(() => routeTableData([{ endpoint: forged, file: "x.ts" }])).toThrow(
      "empty requires list",
    );
  });

  it("assertAccessDeclared rejects entries without an access declaration", () => {
    const entry: RouteTableEntry = {
      auth: "public",
      file: "x.ts",
      method: "GET",
      path: "/x",
      segments: [{ kind: "static", value: "x" }],
    };
    expect(() => {
      assertAccessDeclared([entry]);
    }).not.toThrow();
    const bad = { ...entry, auth: "none" } as unknown as RouteTableEntry;
    expect(() => {
      assertAccessDeclared([bad]);
    }).toThrow("route has no access declaration");
  });
});

describe("routeTableData requirement dependencies", () => {
  it("rejects an endpoint whose requirement dependencies are not satisfied", () => {
    const base = defineRequirement<number, unknown>("base", () => ({ ok: true, value: 1 })),
      dependent = defineRequirement("dependent", [base], (_request, _ctx, [value]) => ({
        ok: true,
        value,
      })),
      ep = defineEndpoint(
        { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/x" },
        async (): Promise<{ ok: boolean }> => ({ ok: true }),
      ),
      forged = {
        ...ep,
        access: { kind: "required", requires: [dependent] },
      } as unknown as Endpoint;
    expect(() => routeTableData([{ endpoint: forged, file: "x.ts" }])).toThrow(
      'endpoint GET /x (x.ts) requires "dependent", which depends on "base", but "base" is not listed in auth.requires',
    );
  });
});

describe("createRouteEntries", () => {
  it("builds dispatcher-ready entries that keep the endpoint objects", async () => {
    const discovered = await discoverEndpoints(fixtures("endpoints-basic")),
      entries = createRouteEntries(discovered);
    expect(entries.map((entry) => `${entry.method} ${entry.path} ${entry.auth}`)).toEqual([
      "GET /health public",
      "GET /users/[id] required",
    ]);
    const health = entries.find((entry) => entry.path === "/health");
    expect(health?.endpoint).toBe(discovered.find((found) => found.file === "health.ts")?.endpoint);
    const handler = createDispatcher(entries, null),
      response = await handler(new Request("http://localhost/health"));
    expect(response.status).toBe(200);
  });

  it("rejects duplicate routes like routeTableData does", async () => {
    const discovered = await discoverEndpoints(fixtures("endpoints-dup"));
    expect(() => createRouteEntries(discovered)).toThrow("duplicate route: GET /same");
  });

  it("rejects a discovered endpoint whose access kind is not a declaration", () => {
    const ep = defineEndpoint(
      { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/x" },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const forged = { ...ep, access: { kind: "none" } } as unknown as Endpoint;
    expect(() => createRouteEntries([{ endpoint: forged, file: "x.ts" }])).toThrow(
      "route has no access declaration",
    );
  });
});

describe("routeTableSource and buildRouteTable", () => {
  it("generates a route table module importing the endpoint files by relative path", async () => {
    const entries = routeTableData(await discoverEndpoints(fixtures("endpoints-basic"))),
      source = routeTableSource(
        entries,
        "/abs/app/src/endpoints",
        "/abs/app/src/routes.generated.ts",
      );
    expect(source).toContain("// Generated by kamski-routes from the endpoint declarations.");
    expect(source).toContain(
      'import { defineRoute, type Endpoint, type RouteEntry } from "@kamski-js/backend";',
    );
    expect(source).toContain('import endpoint0 from "./endpoints/health.ts";');
    expect(source).toContain('import endpoint1 from "./endpoints/get-user.ts";');
    expect(source).toContain("export const endpoints: Endpoint[] = [endpoint0, endpoint1];");
    expect(source).toContain(
      'defineRoute({ auth: "public", endpoint: endpoint0, method: "GET", path: "/health", segments: [{"kind":"static","value":"health"}] })',
    );
    expect(source).toContain(
      'defineRoute({ auth: "required", endpoint: endpoint1, method: "GET", path: "/users/[id]", segments: [{"kind":"static","value":"users"},{"kind":"param","name":"id"}] })',
    );
    expect(source.endsWith("];\n")).toBe(true);
  });

  it("imports endpoint files across directories with parent segments", async () => {
    const entries = routeTableData(await discoverEndpoints(fixtures("endpoints-basic"))),
      source = routeTableSource(
        entries,
        "/abs/app/endpoints",
        "/abs/app/src/lib/routes.generated.ts",
      );
    expect(source).toContain('import endpoint0 from "../../endpoints/health.ts";');
  });

  it("generates an empty table for an empty declaration list", () => {
    const source = routeTableSource([], "/abs/app/endpoints", "/abs/app/routes.generated.ts");
    expect(source).toContain("export const endpoints: Endpoint[] = [];");
    expect(source).toContain("export const routes: RouteEntry[] = [\n];");
  });

  it("writes the table file and returns its data", async () => {
    const dir = await mkdtemp(join(tmpdir(), "backend-build-test-"));
    try {
      const outFile = join(dir, "a", "b", "routes.generated.ts"),
        entries = await buildRouteTable({ endpointsDir: fixtures("endpoints-basic"), outFile });
      expect(entries).toHaveLength(2);
      const written = await readFile(outFile, "utf8");
      expect(written).toContain("export const routes: RouteEntry[]");
      expect(written).toContain('from "@kamski-js/backend"');
      expect(written).not.toContain(dir);
      await expect(
        buildRouteTable({
          endpointsDir: fixtures("endpoints-dup"),
          outFile: join(dir, "dup.generated.ts"),
        }),
      ).rejects.toThrow("duplicate route");
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});
