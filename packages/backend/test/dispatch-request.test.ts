import { describe, expect, it } from "vite-plus/test";
import { dispatchRequest, endpoint, route, v, type RouteEntry } from "../src/index.ts";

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
  it("returns the endpoint response when a route matches", async () => {
    const response = await dispatchRequest(routes, null, new Request("http://localhost/health"));
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({ status: "ok" });
  });

  it("returns null when no path matches, so the caller can fall through", async () => {
    const response = await dispatchRequest(routes, null, new Request("http://localhost/nope"));
    expect(response).toBeNull();
  });

  it("answers a JSON 404 when the path matches but the method does not", async () => {
    const response = await dispatchRequest(
      routes,
      null,
      new Request("http://localhost/health", { method: "POST" }),
    );
    expect(response?.status).toBe(404);
    await expect(response?.json()).resolves.toEqual({ error: "not_found" });
  });

  it("returns null for an empty table", async () => {
    const response = await dispatchRequest([], null, new Request("http://localhost/health"));
    expect(response).toBeNull();
  });
});
