import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  endpoint,
  raw,
  route,
  sseResponse,
  v,
  withResponse,
  type Endpoint,
  type RouteEntry,
} from "../src/index.ts";

function entryOf(ep: Endpoint): RouteEntry {
  return route({
    auth: ep.access.kind,
    endpoint: ep,
    method: ep.method,
    path: ep.path,
    segments: ep.segments,
  });
}

async function* tickEvents(): AsyncGenerator<{ data: string; event: string }> {
  yield { data: "one", event: "tick" };
}

function caller(
  routes: RouteEntry[],
  ctx: unknown,
): (path: string, init?: RequestInit) => Promise<Response> {
  const handler = createDispatcher(routes, ctx);
  return async (path: string, init?: RequestInit): Promise<Response> => {
    const response = await handler(new Request(`http://localhost${path}`, init));
    return response;
  };
}

describe("wrapped values and raw outputs", () => {
  it("validates a wrapped value and attaches its headers and cookies", async () => {
    const loginEp = endpoint(
      {
        auth: "public",
        method: "POST",
        output: v.object({ name: v.string() }),
        path: "/login",
      },
      async () =>
        withResponse({ name: "ada", secret: "do-not-leak" } as { name: string }, {
          headers: { "x-login": "yes" },
          setCookie: ["sid=abc; Path=/; HttpOnly", "seen=1; Path=/"],
        }),
    );
    const res = await caller([entryOf(loginEp)], null)("/login", { method: "POST" });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ name: "ada" });
    expect(res.headers.get("x-login")).toBe("yes");
    expect(res.headers.getSetCookie()).toEqual(["sid=abc; Path=/; HttpOnly", "seen=1; Path=/"]);
  });

  it("rejects a wrapped value that fails output validation", async () => {
    const badEp = endpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/wrapped-bad",
      },
      async () => withResponse({ ok: "yes" } as unknown as { ok: boolean }),
    );
    const res = await caller([entryOf(badEp)], null)("/wrapped-bad");
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "response_validation_failed" });
  });

  it("passes a streamed response through for a raw output", async () => {
    const feedEp = endpoint(
      { auth: "public", method: "GET", output: raw("text/event-stream"), path: "/feed" },
      async (): Promise<Response> => sseResponse(tickEvents()),
    );
    const res = await caller([entryOf(feedEp)], null)("/feed");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await expect(res.text()).resolves.toContain("event: tick");
  });

  it("fails a raw output whose handler returns a plain value", async () => {
    const badEp = endpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/raw-bad" },
      async (): Promise<Response> => "not a response" as unknown as Response,
    );
    const res = await caller([entryOf(badEp)], null)("/raw-bad");
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "response_validation_failed" });
  });
});
