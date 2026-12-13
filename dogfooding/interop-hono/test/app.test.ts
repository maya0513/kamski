import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createCtx, filterNotes, seedNotes } from "../src/notes.ts";
import { routeEntries } from "@kamski-js/backend";
import { endpoints, routes } from "../src/routes.ts";
import { startServer } from "../src/server.ts";

function makeApp() {
  const ctx = createCtx("test-key");
  return { app: createApp(ctx), ctx };
}

describe("hono host routes", () => {
  it("serves the host page and host health", async () => {
    const { app } = makeApp();
    const page = await app.request("/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Field Notes");
    const health = await app.request("/host/health");
    expect(await health.json()).toEqual({ host: "hono", status: "ok" });
  });

  it("answers host 404 outside the catch-all", async () => {
    const { app } = makeApp();
    const response = await app.request("/nowhere");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "host_not_found" });
  });

  it("falls through to the host 404 for unknown api paths", async () => {
    const { app } = makeApp();
    const response = await app.request("/api/unknown");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "host_not_found" });
  });

  it("answers the kamski 404 for a known path with a wrong method", async () => {
    const { app } = makeApp();
    const response = await app.request("/api/health", { method: "POST" });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("kamski endpoints under the catch-all", () => {
  it("lists, filters, and reads notes", async () => {
    const { app } = makeApp();
    const all = await (await app.request("/api/notes")).json();
    expect(all).toMatchObject({ total: 3 });
    const pinned = await (await app.request("/api/notes?pinned=true")).json();
    expect(pinned).toMatchObject({ total: 1 });
    const unpinned = await (await app.request("/api/notes?pinned=false")).json();
    expect(unpinned).toMatchObject({ total: 2 });
    const tagged = await (await app.request("/api/notes?tag=garden")).json();
    expect(tagged).toMatchObject({ total: 1 });
    const searched = await (await app.request("/api/notes?q=SPARROWS")).json();
    expect(searched).toMatchObject({ total: 1 });
    const missed = await (await app.request("/api/notes?q=teapot")).json();
    expect(missed).toMatchObject({ total: 0 });
    const detail = await app.request("/api/notes/note-2");
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ title: "Hedge sparrows" });
    const missing = await app.request("/api/notes/note-99");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "note_not_found" });
    const health = await app.request("/api/health");
    expect(await health.json()).toEqual({ notes: 3, status: "ok" });
  });

  it("rejects an invalid query through kamski validation", async () => {
    const { app } = makeApp();
    const response = await app.request("/api/notes?tag=space");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "validation_failed" });
  });

  it("requires the api key to create a note", async () => {
    const { app } = makeApp();
    const body = JSON.stringify({ body: "Rain by noon.", tag: "weather", title: "Rain" });
    const denied = await app.request("/api/notes", {
      body,
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: "unauthorized" });
    const wrong = await app.request("/api/notes", {
      body,
      headers: { "content-type": "application/json", "x-api-key": "wrong" },
      method: "POST",
    });
    expect(wrong.status).toBe(401);
  });

  it("creates notes with and without pinned", async () => {
    const { app, ctx } = makeApp();
    const headers = { "content-type": "application/json", "x-api-key": "test-key" };
    const first = await app.request("/api/notes", {
      body: JSON.stringify({ body: "Rain by noon.", pinned: true, tag: "weather", title: "Rain" }),
      headers,
      method: "POST",
    });
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ id: "note-4", pinned: true });
    const second = await app.request("/api/notes", {
      body: JSON.stringify({ body: "Beans are up.", tag: "garden", title: "Beans" }),
      headers,
      method: "POST",
    });
    expect(await second.json()).toMatchObject({ id: "note-5", pinned: false });
    expect(ctx.notes).toHaveLength(5);
    const invalid = await app.request("/api/notes", {
      body: JSON.stringify({ body: "", tag: "garden", title: "" }),
      headers,
      method: "POST",
    });
    expect(invalid.status).toBe(400);
  });
});

describe("route table assembly", () => {
  it("maps declarations to route entries", () => {
    expect(routes).toHaveLength(endpoints.length);
    expect(
      routeEntries(endpoints).map((entry) => `${entry.method} ${entry.path} ${entry.auth}`),
    ).toEqual([
      "GET /api/health public",
      "GET /api/notes/[id] public",
      "GET /api/notes public",
      "POST /api/notes required",
    ]);
  });

  it("filters notes directly", () => {
    expect(filterNotes(seedNotes, {})).toHaveLength(3);
    expect(filterNotes(seedNotes, { pinned: true, q: "frost", tag: "weather" })).toHaveLength(1);
  });
});

describe("node server entry", () => {
  it("serves the hono app over HTTP", async () => {
    const server = await startServer(0, "test-key");
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/api/health`);
      expect(await response.json()).toEqual({ notes: 3, status: "ok" });
    } finally {
      await server.close();
    }
  });
});
