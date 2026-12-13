import { createTestClient } from "@kamski-js/backend/testing";
import { describe, expect, it } from "vitest";
import { createCtx, filterBooks, seedBooks, slugify } from "../src/books.ts";
import { endpoints } from "../src/endpoints.ts";
import { routeEntries } from "@kamski-js/backend";
import { routes } from "../src/routes.ts";

function makeClient() {
  const ctx = createCtx();
  return { client: createTestClient(endpoints, { ctx }), ctx };
}

describe("reading list endpoints", () => {
  it("lists and filters books", async () => {
    const { client } = makeClient();
    const all = await client.request("GET", "/api/books");
    expect(await all.json()).toMatchObject({ total: 3 });
    const filtered = await client.request(
      "GET",
      "/api/books?genre=fiction&finished=true&minPages=100&q=ferry&tags=sea&tags=winter",
    );
    expect(await filtered.json()).toMatchObject({ total: 1 });
    const missed = await client.request("GET", "/api/books?q=teapot");
    expect(await missed.json()).toMatchObject({ total: 0 });
    const detail = await client.request("GET", "/api/books/salt-marsh-poems");
    expect(await detail.json()).toMatchObject({ title: "Salt Marsh Poems" });
    const missing = await client.request("GET", "/api/books/teapot");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "book_not_found" });
    const health = await client.request("GET", "/api/health");
    expect(await health.json()).toEqual({ books: 3, status: "ok" });
  });

  it("logs in, reads the session, and creates a book", async () => {
    const { client, ctx } = makeClient();
    const anonymous = await client.request("GET", "/api/me");
    expect(anonymous.status).toBe(401);
    const denied = await client.request("POST", "/api/login", {
      body: { email: "reader@example.com", password: "wrong" },
    });
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: "invalid_credentials" });
    const loggedIn = await client.request("POST", "/api/login", {
      body: { email: "reader@example.com", password: "reading-card" },
    });
    expect(loggedIn.status).toBe(200);
    expect(await loggedIn.json()).toEqual({ name: "Reader" });
    const me = await client.request("GET", "/api/me");
    expect(await me.json()).toEqual({ name: "Reader" });
    const csrf = client.cookieValue("kamski_csrf");
    if (csrf === undefined) {
      throw new Error("no csrf cookie");
    }
    const created = await client.request("POST", "/api/books", {
      body: {
        author: "Sora Ito",
        finished: false,
        genre: "essay",
        pages: 96,
        series: null,
        tags: ["rivers"],
        title: "River Notes",
      },
      csrf,
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ rating: null, slug: "river-notes" });
    const withOptional = await client.request("POST", "/api/books", {
      body: {
        author: "Sora Ito",
        finished: true,
        genre: "poetry",
        pages: 64,
        rating: 4.5,
        series: "River",
        subtitle: "Poems",
        tags: [],
        title: "River Poems",
      },
      csrf,
    });
    expect(await withOptional.json()).toMatchObject({ rating: 4.5, subtitle: "Poems" });
    expect(ctx.books).toHaveLength(5);
  });

  it("rejects invalid input through kamski validation", async () => {
    const { client } = makeClient();
    const response = await client.request("GET", "/api/books?minPages=-1");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "validation_failed" });
  });
});

describe("route table assembly and domain helpers", () => {
  it("maps declarations to route entries", () => {
    expect(routes).toHaveLength(endpoints.length);
    expect(
      routeEntries(endpoints).map((entry) => `${entry.method} ${entry.path} ${entry.auth}`),
    ).toEqual([
      "GET /api/books/[slug] public",
      "GET /api/books public",
      "POST /api/books required",
      "GET /api/health public",
      "POST /api/login public",
      "GET /api/me required",
    ]);
  });

  it("filters and slugifies directly", () => {
    expect(filterBooks(seedBooks, {})).toHaveLength(3);
    expect(filterBooks(seedBooks, { genre: "fiction" })).toHaveLength(1);
    expect(filterBooks(seedBooks, { finished: false })).toHaveLength(1);
    expect(filterBooks(seedBooks, { minPages: 200 })).toHaveLength(1);
    expect(filterBooks(seedBooks, { q: "ridge" })).toHaveLength(1);
    expect(filterBooks(seedBooks, { q: "teapot" })).toHaveLength(0);
    expect(filterBooks(seedBooks, { tags: ["sea", "birds"] })).toHaveLength(1);
    expect(filterBooks(seedBooks, { tags: ["sea", "mountains"] })).toHaveLength(0);
    expect(slugify("  River Notes  ")).toBe("river-notes");
  });
});
