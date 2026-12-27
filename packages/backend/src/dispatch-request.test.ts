import { describe, expect, it } from "vite-plus/test";
import {
  dispatchRequest,
  defineEndpoint,
  defineRoute,
  type Endpoint,
  type RouteEntry,
} from "./index.ts";
import { v, makeSchema } from "@kamski-js/validation";

import { entryOf } from "./dispatch.test-helpers.ts";

const healthEp = defineEndpoint(
  { auth: "public", method: "GET", output: v.object({ status: v.literal("ok") }), path: "/health" },
  async (): Promise<{ status: "ok" }> => ({ status: "ok" }),
);

const routes: RouteEntry[] = [
  defineRoute({
    auth: healthEp.access.kind,
    endpoint: healthEp,
    method: healthEp.method,
    path: healthEp.path,
    segments: healthEp.segments,
  }),
];

describe("dispatchRequest (fallthrough for integrated handlers)", () => {
  it("fails closed when a required declaration has an empty requires list", async () => {
    const forged: Endpoint = {
      ...healthEp,
      access: { kind: "required", requires: [] },
    };
    const forgedRoutes: RouteEntry[] = [
      defineRoute({
        auth: forged.access.kind,
        endpoint: forged,
        method: forged.method,
        path: forged.path,
        segments: forged.segments,
      }),
    ];
    const response = await dispatchRequest(forgedRoutes, new Request("http://localhost/health"), {
      ctx: null,
    });
    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toEqual({ error: "forbidden" });
  });

  it("returns the endpoint response when a route matches", async () => {
    const response = await dispatchRequest(routes, new Request("http://localhost/health"), {
      ctx: null,
    });
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ status: "ok" });
  });

  it("fails closed when the declaration does not declare its path parameters", async () => {
    const forged: Endpoint = { ...paramFirstEp, input: {} };
    const response = await dispatchRequest([entryOf(forged)], new Request("http://localhost/x/b"), {
      ctx: null,
    });
    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toEqual({ error: "forbidden" });
  });

  it("returns null when no path matches, so the caller can fall through", async () => {
    const response = await dispatchRequest(routes, new Request("http://localhost/nope"), {
      ctx: null,
    });
    expect(response).toBeNull();
  });

  it("answers a JSON 404 when the path matches but the method does not", async () => {
    const response = await dispatchRequest(
      routes,
      new Request("http://localhost/health", {
        method: "POST",
      }),
      { ctx: null },
    );
    expect(response?.status).toBe(404);
    await expect(response?.json()).resolves.toEqual({ error: "not_found" });
  });

  it("returns null for an empty table", async () => {
    const response = await dispatchRequest([], new Request("http://localhost/health"), {
      ctx: null,
    });
    expect(response).toBeNull();
  });
});

const paramFirstEp = defineEndpoint(
  {
    auth: "public",
    input: { params: v.object({ name: v.string() }) },
    method: "GET",
    output: v.object({ hit: v.literal("param") }),
    path: "/[name]/b",
  },
  async (): Promise<{ hit: "param" }> => ({ hit: "param" }),
);
const staticFirstEp = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hit: v.literal("static") }),
    path: "/a/b",
  },
  async (): Promise<{ hit: "static" }> => ({ hit: "static" }),
);
const rootEp = defineEndpoint(
  { auth: "public", method: "GET", output: v.object({ hit: v.literal("root") }), path: "/" },
  async (): Promise<{ hit: "root" }> => ({ hit: "root" }),
);
const staticListEp = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hit: v.literal("static") }),
    path: "/users/list",
  },
  async (): Promise<{ hit: "static" }> => ({ hit: "static" }),
);
const paramProfileEp = defineEndpoint(
  {
    auth: "public",
    input: { params: v.object({ name: v.string() }) },
    method: "GET",
    output: v.object({ hit: v.literal("param") }),
    path: "/[name]/profile",
  },
  async (): Promise<{ hit: "param" }> => ({ hit: "param" }),
);

describe("dispatchRequest route index (first-segment candidates)", () => {
  it("keeps table order: a param-first row listed earlier wins over a static row", async () => {
    const table = [entryOf(paramFirstEp), entryOf(staticFirstEp)];
    const response = await dispatchRequest(table, new Request("http://localhost/a/b"), {
      ctx: null,
    });
    await expect(response?.json()).resolves.toEqual({ hit: "param" });
  });

  it("keeps table order: a static row listed earlier wins over a param-first row", async () => {
    const table = [entryOf(staticFirstEp), entryOf(paramFirstEp)];
    const response = await dispatchRequest(table, new Request("http://localhost/a/b"), {
      ctx: null,
    });
    await expect(response?.json()).resolves.toEqual({ hit: "static" });
  });

  it("reaches a param-first row merged after the static rows for its first segment", async () => {
    const table = [entryOf(staticListEp), entryOf(paramProfileEp)];
    const response = await dispatchRequest(table, new Request("http://localhost/users/profile"), {
      ctx: null,
    });
    await expect(response?.json()).resolves.toEqual({ hit: "param" });
  });

  it("falls back to param-first rows when the first segment is not in the index", async () => {
    const table = [entryOf(healthEp), entryOf(paramFirstEp)];
    const response = await dispatchRequest(table, new Request("http://localhost/zzz/b"), {
      ctx: null,
    });
    await expect(response?.json()).resolves.toEqual({ hit: "param" });
  });

  it("returns null when a param matches but a later static segment does not", async () => {
    const table = [entryOf(paramFirstEp), entryOf(staticFirstEp)];
    const response = await dispatchRequest(table, new Request("http://localhost/a/c"), {
      ctx: null,
    });
    expect(response).toBeNull();
  });

  it("preserves sorted priority across static, param and rest second segments", async () => {
    const staticSecondEp = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ y: v.string() }) },
        method: "GET",
        output: v.object({ hit: v.string() }),
        path: "/a/b/[y]",
      },
      async (): Promise<{ hit: string }> => ({ hit: "static-second" }),
    );
    const paramSecondEp = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ x: v.string() }) },
        method: "GET",
        output: v.object({ hit: v.string() }),
        path: "/a/[x]/c",
      },
      async (): Promise<{ hit: string }> => ({ hit: "param-second" }),
    );
    const restSecondEp = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ rest: restSegments }) },
        method: "GET",
        output: v.object({ hit: v.string() }),
        path: "/a/[...rest]",
      },
      async (): Promise<{ hit: string }> => ({ hit: "rest" }),
    );
    const table = [entryOf(staticSecondEp), entryOf(paramSecondEp), entryOf(restSecondEp)];
    const both = await dispatchRequest(table, new Request("http://localhost/a/b/c"), {
      ctx: null,
    });
    await expect(both?.json()).resolves.toEqual({ hit: "static-second" });
    const param = await dispatchRequest(table, new Request("http://localhost/a/z/c"), {
      ctx: null,
    });
    await expect(param?.json()).resolves.toEqual({ hit: "param-second" });
    const deep = await dispatchRequest(table, new Request("http://localhost/a/z/w"), {
      ctx: null,
    });
    await expect(deep?.json()).resolves.toEqual({ hit: "rest" });
    const shallow = await dispatchRequest(table, new Request("http://localhost/a/b"), {
      ctx: null,
    });
    await expect(shallow?.json()).resolves.toEqual({ hit: "rest" });
  });

  it("serves the root row only for the root path", async () => {
    const table = [entryOf(rootEp), entryOf(healthEp)];
    const rootResponse = await dispatchRequest(table, new Request("http://localhost/"), {
      ctx: null,
    });
    await expect(rootResponse?.json()).resolves.toEqual({ hit: "root" });
    const missResponse = await dispatchRequest(table, new Request("http://localhost/zzz"), {
      ctx: null,
    });
    expect(missResponse).toBeNull();
  });
});

const restSegments = v.array(v.string());
const filesEp = defineEndpoint(
  {
    auth: "public",
    input: { params: v.object({ path: restSegments }) },
    method: "GET",
    output: v.object({ path: restSegments }),
    path: "/files/[...path]",
  },
  async (input): Promise<{ path: string[] }> => ({ path: input.params.path }),
);

const catchAllEp = defineEndpoint(
  {
    auth: "public",
    input: { params: v.object({ all: restSegments }) },
    method: "GET",
    output: v.object({ all: restSegments }),
    path: "/[...all]",
  },
  async (input): Promise<{ all: string[] }> => ({ all: input.params.all }),
);

describe("dispatchRequest rest segments", () => {
  it("passes the remaining segments as an array param", async () => {
    const response = await dispatchRequest(
      [entryOf(filesEp)],
      new Request("http://localhost/files/a/b/c"),
      {
        ctx: null,
      },
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ path: ["a", "b", "c"] });
  });
  it("matches zero remaining segments as an empty array", async () => {
    const response = await dispatchRequest(
      [entryOf(filesEp)],
      new Request("http://localhost/files"),
      {
        ctx: null,
      },
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ path: [] });
  });
  it("decodes each segment and keeps encoded slashes inside one segment", async () => {
    const response = await dispatchRequest(
      [entryOf(filesEp)],
      new Request("http://localhost/files/a%20b/c"),
      { ctx: null },
    );
    await expect(response?.json()).resolves.toEqual({ path: ["a b", "c"] });
    const encoded = await dispatchRequest(
      [entryOf(filesEp)],
      new Request("http://localhost/files/a%2Fb"),
      { ctx: null },
    );
    await expect(encoded?.json()).resolves.toEqual({ path: ["a/b"] });
  });
  it("a rest-only path matches the root as well", async () => {
    const table = [entryOf(catchAllEp)];
    const root = await dispatchRequest(table, new Request("http://localhost/"), { ctx: null });
    expect(root?.status).toBe(200);
    await expect(root?.json()).resolves.toEqual({ all: [] });
    const deep = await dispatchRequest(table, new Request("http://localhost/x/y"), { ctx: null });
    await expect(deep?.json()).resolves.toEqual({ all: ["x", "y"] });
  });
  it("keeps table order between a param route and a rest route", async () => {
    const oneEp = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ name: v.string() }) },
        method: "GET",
        output: v.object({ hit: v.string() }),
        path: "/files/[name]",
      },
      async (input): Promise<{ hit: string }> => ({ hit: `one:${input.params.name}` }),
    );
    const table = [entryOf(oneEp), entryOf(filesEp)];
    const single = await dispatchRequest(table, new Request("http://localhost/files/a"), {
      ctx: null,
    });
    await expect(single?.json()).resolves.toEqual({ hit: "one:a" });
    const deep = await dispatchRequest(table, new Request("http://localhost/files/a/b"), {
      ctx: null,
    });
    await expect(deep?.json()).resolves.toEqual({ path: ["a", "b"] });
  });
});

const coercedNumbers = v.array(v.coerce.number());
const numbers = v.array(v.number());
const searchQuery = v.object({
  n: v.optional(coercedNumbers),
  q: v.string(),
  tag: restSegments,
});
const searchOutput = v.object({
  n: v.optional(numbers),
  q: v.string(),
  tag: restSegments,
});
const searchEp = defineEndpoint(
  {
    auth: "public",
    input: { query: searchQuery },
    method: "GET",
    output: searchOutput,
    path: "/search",
  },
  async (input): Promise<{ n?: number[]; q: string; tag: string[] }> => input.query,
);

describe("dispatchRequest array query values", () => {
  it("collects every value for array-declared keys and keeps first-wins elsewhere", async () => {
    const response = await dispatchRequest(
      [entryOf(searchEp)],
      new Request("http://localhost/search?q=first&q=second&tag=a&tag=b&n=1&n=2"),
      { ctx: null },
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ n: [1, 2], q: "first", tag: ["a", "b"] });
  });

  it("wraps a single value for an array-declared key", async () => {
    const response = await dispatchRequest(
      [entryOf(searchEp)],
      new Request("http://localhost/search?q=x&tag=only"),
      { ctx: null },
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ q: "x", tag: ["only"] });
  });

  it("keeps first-wins for every key when the schema has no description", async () => {
    const rawQuery = makeSchema<{ tag: string }>((value) => ({
      ok: true,
      value: value as { tag: string },
    }));
    const declared = defineEndpoint(
      {
        auth: "public",
        input: { query: v.object({ tag: v.string() }) },
        method: "GET",
        output: v.object({ tag: v.string() }),
        path: "/raw",
      },
      async (input): Promise<{ tag: string }> => ({ tag: input.query.tag }),
    );
    const rawEp: Endpoint = { ...declared, input: { query: rawQuery } };
    const response = await dispatchRequest(
      [entryOf(rawEp)],
      new Request("http://localhost/raw?tag=a&tag=b"),
      { ctx: null },
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ tag: "a" });
  });
});
