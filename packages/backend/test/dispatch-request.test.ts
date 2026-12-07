import { describe, expect, it } from "vite-plus/test";
import {
  dispatchRequest,
  endpoint,
  route,
  v,
  type Endpoint,
  type RouteEntry,
} from "../src/index.ts";

const healthEp = endpoint(
  { auth: "public", method: "GET", output: v.object({ status: v.literal("ok") }), path: "/health" },
  async (): Promise<{ status: "ok" }> => ({ status: "ok" }),
);

const routes: RouteEntry[] = [
  route({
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
      route({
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

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}

const paramFirstEp = endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hit: v.literal("param") }),
    path: "/[name]/b",
  },
  async (): Promise<{ hit: "param" }> => ({ hit: "param" }),
);
const staticFirstEp = endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ hit: v.literal("static") }),
    path: "/a/b",
  },
  async (): Promise<{ hit: "static" }> => ({ hit: "static" }),
);
const rootEp = endpoint(
  { auth: "public", method: "GET", output: v.object({ hit: v.literal("root") }), path: "/" },
  async (): Promise<{ hit: "root" }> => ({ hit: "root" }),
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
