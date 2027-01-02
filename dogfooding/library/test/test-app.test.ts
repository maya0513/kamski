import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

describe("library through createTestApp", () => {
  it("serves pages and the generated client through one dispatch", async () => {
    const app = await createTestApp({
      env: {
        LIBRARY_DATABASE_PATH: `/tmp/kamski-library-test-app-${crypto.randomUUID()}.db`,
        NODE_ENV: "test",
      },
    });
    const books = await app.request("/books");
    expect(books.status).toBe(200);
    expect(await books.text()).toContain("titles shown");

    const trailing = await app.request("/books/?sort=year");
    expect(trailing.status).toBe(308);
    expect(trailing.headers.get("location")).toBe("/books?sort=year");
    const doubled = await app.request("http://localhost//books");
    expect(doubled.status).toBe(308);
    expect(doubled.headers.get("location")).toBe("/books");

    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);
    const { body } = await app.client.request("GET /api/books");
    expect(body.items.length).toBeGreaterThan(0);
    expect(app.clientEnv).toEqual({});
  });
});
