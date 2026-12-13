import { describe, expect, it } from "vitest";
import { routeEntries } from "@kamski-js/backend";
import { createApiHandler } from "../src/lib/api.ts";
import { endpoints } from "../src/lib/endpoints.ts";
import { createCtx, filterHikes, seedHikes, slugify } from "../src/lib/hikes.ts";
import { ctx as sharedCtx } from "../src/lib/state.ts";

function makeHandler() {
  const appCtx = createCtx("test-key");
  return { appCtx, handle: createApiHandler(appCtx) };
}

function request(path: string, init?: RequestInit): Request {
  return new Request(`http://localhost${path}`, init);
}

describe("kamski endpoints under the astro catch-all", () => {
  it("lists, filters, and reads hikes", async () => {
    const { handle } = makeHandler();
    const all = await (await handle(request("/api/hikes"))).json();
    expect(all).toMatchObject({ total: 3 });
    const steep = await (await handle(request("/api/hikes?difficulty=steep"))).json();
    expect(steep).toMatchObject({ total: 1 });
    const long = await (await handle(request("/api/hikes?minKm=9"))).json();
    expect(long).toMatchObject({ total: 2 });
    const both = await (await handle(request("/api/hikes?difficulty=easy&minKm=9"))).json();
    expect(both).toMatchObject({ total: 0 });
    const detail = await handle(request("/api/hikes/pine-ridge"));
    expect(await detail.json()).toMatchObject({ name: "Pine Ridge Traverse" });
    const missing = await handle(request("/api/hikes/teapot"));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "hike_not_found" });
    const health = await handle(request("/api/health"));
    expect(await health.json()).toEqual({ hikes: 3, status: "ok" });
  });

  it("rejects invalid input through kamski validation", async () => {
    const { handle } = makeHandler();
    const response = await handle(request("/api/hikes?minKm=-1"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "validation_failed" });
  });

  it("falls through to the host 404 for unknown api paths", async () => {
    const { handle } = makeHandler();
    const response = await handle(request("/api/unknown"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "host_not_found" });
  });

  it("answers the kamski 404 for a known path with a wrong method", async () => {
    const { handle } = makeHandler();
    const response = await handle(request("/api/health", { method: "POST" }));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("requires the api key to create a hike and slugifies the name", async () => {
    const { appCtx, handle } = makeHandler();
    const body = JSON.stringify({ difficulty: "easy", km: 2, name: "Meadow  Walk!" });
    const denied = await handle(
      request("/api/hikes", {
        body,
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
    );
    expect(denied.status).toBe(401);
    const created = await handle(
      request("/api/hikes", {
        body,
        headers: { "content-type": "application/json", "x-api-key": "test-key" },
        method: "POST",
      }),
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ slug: "meadow-walk" });
    expect(appCtx.hikes).toHaveLength(4);
  });
});

describe("route table assembly and domain helpers", () => {
  it("maps declarations to route entries", () => {
    expect(
      routeEntries(endpoints).map((entry) => `${entry.method} ${entry.path} ${entry.auth}`),
    ).toEqual([
      "GET /api/health public",
      "GET /api/hikes/[slug] public",
      "GET /api/hikes public",
      "POST /api/hikes required",
    ]);
  });

  it("filters and slugifies directly", () => {
    expect(filterHikes(seedHikes, {})).toHaveLength(3);
    expect(slugify("  Summit Spur  ")).toBe("summit-spur");
    expect(sharedCtx.apiKey).toBe("trail-log-dev-key");
    expect(sharedCtx.hikes).toHaveLength(3);
  });
});
