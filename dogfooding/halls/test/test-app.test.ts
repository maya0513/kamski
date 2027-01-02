import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

describe("halls through createTestApp", () => {
  it("serves localized pages and canonical redirects", async () => {
    const app = await createTestApp({ env: { NODE_ENV: "test" } });
    const status = await app.request("/status");
    expect(status.status).toBe(200);
    const japanese = await app.request("/ja/status");
    expect(japanese.status).toBe(200);

    const trailing = await app.request("/guide/?from=nav");
    expect(trailing.status).toBe(308);
    expect(trailing.headers.get("location")).toBe("/guide?from=nav");
    const doubled = await app.request("http://localhost//guide");
    expect(doubled.status).toBe(308);
    expect(doubled.headers.get("location")).toBe("/guide");

    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);
    const { body } = await app.client.request("GET /api/halls");
    expect(body.halls.length).toBeGreaterThan(0);
  });
});
