import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, raw, sseResponse, withResponse } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf, caller } from "./dispatch.test-helpers.ts";

async function* tickEvents(): AsyncGenerator<{ data: string; event: string }> {
  yield { data: "one", event: "tick" };
}

describe("wrapped values and raw outputs", () => {
  it("validates a wrapped value and attaches its headers and cookies", async () => {
    const loginEp = defineEndpoint(
      {
        auth: "public",
        invalidates: [],
        method: "POST",
        output: v.object({ name: v.string() }),
        path: "/login",
        responseHeaders: { "x-login": "Marks a completed login." },
      },
      async () =>
        withResponse(
          { name: "ada", secret: "do-not-leak-do-not-leak-do-not-leak" } as { name: string },
          {
            headers: { "x-login": "yes" },
            setCookie: ["sid=abc; Path=/; HttpOnly", "seen=1; Path=/"],
          },
        ),
    );
    const res = await caller([entryOf(loginEp)], null)("/login", { method: "POST" });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ name: "ada" });
    expect(res.headers.get("x-login")).toBe("yes");
    expect(res.headers.getSetCookie()).toEqual(["sid=abc; Path=/; HttpOnly", "seen=1; Path=/"]);
  });

  it("rejects a wrapped value that fails output validation", async () => {
    const badEp = defineEndpoint(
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
    const feedEp = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: raw("text/event-stream"),
        path: "/feed",
        responseHeaders: { "cache-control": "Keeps the stream uncached." },
      },
      async (): Promise<Response> => sseResponse(tickEvents()),
    );
    const res = await caller([entryOf(feedEp)], null)("/feed");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await expect(res.text()).resolves.toContain("event: tick");
  });

  it("fails a raw output whose handler returns a plain value", async () => {
    const badEp = defineEndpoint(
      { auth: "public", method: "GET", output: raw("text/plain"), path: "/raw-bad" },
      async (): Promise<Response> => "not a response" as unknown as Response,
    );
    const res = await caller([entryOf(badEp)], null)("/raw-bad");
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "response_validation_failed" });
  });
});

describe("combined input validation", () => {
  it("collects params, query, and body issues in one response", async () => {
    const ep = defineEndpoint(
      {
        auth: "public",
        input: {
          body: v.object({ name: v.string({ minLength: 1 }) }),
          params: v.object({ id: v.string({ minLength: 2 }) }),
          query: v.object({ page: v.coerce.number() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/shops/[id]",
      },
      async (): Promise<{ ok: boolean }> => ({ ok: true }),
    );
    const response = await caller([entryOf(ep)], null)("/shops/a?page=xyz", {
      body: JSON.stringify({ name: "" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { issues: { path: string[] }[] };
    expect(body.issues.map((issue) => issue.path)).toEqual([
      ["params", "id"],
      ["query", "page"],
      ["body", "name"],
    ]);
  });
});
