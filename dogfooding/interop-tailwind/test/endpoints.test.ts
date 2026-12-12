import { createTestClient } from "@kamski-js/backend/testing";
import { describe, expect, it } from "vitest";
import booksEndpoint from "../endpoints/books.ts";
import health from "../endpoints/health.ts";
import { createCtx } from "../kamski.server.ts";

describe("reading list endpoints", () => {
  it("lists and filters books", async () => {
    const client = createTestClient([booksEndpoint, health], { ctx: createCtx() });
    const all = await client.request("GET", "/api/books");
    expect(await all.json()).toMatchObject({ total: 3 });
    const finished = await client.request("GET", "/api/books?finished=true");
    expect(await finished.json()).toMatchObject({ total: 2 });
    const poetry = await client.request("GET", "/api/books?genre=poetry&finished=false");
    expect(await poetry.json()).toMatchObject({ total: 0 });
    const healthResponse = await client.request("GET", "/api/health");
    expect(await healthResponse.json()).toEqual({ books: 3, status: "ok" });
  });
});
