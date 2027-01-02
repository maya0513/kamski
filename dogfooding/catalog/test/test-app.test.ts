import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

describe("catalog through createTestApp", () => {
  it("serves static pages, the generated client, and canonical redirects", async () => {
    const app = await createTestApp({
      env: {
        FREE_SHIPPING_THRESHOLD_YEN: "5000",
        NODE_ENV: "test",
        SUPPORT_URL: "https://catalog.example/help",
      },
    });
    // Static pages are built files, outside createTestApp; the dispatch
    // still canonicalizes their URLs and serves endpoints and public files.
    const trailing = await app.request("/products/?sort=price");
    expect(trailing.status).toBe(308);
    expect(trailing.headers.get("location")).toBe("/products?sort=price");
    const doubled = await app.request("http://localhost//products");
    expect(doubled.status).toBe(308);
    expect(doubled.headers.get("location")).toBe("/products");
    const unknown = await app.request("/no-such-page/");
    expect(unknown.status).toBe(404);

    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);
    expect(stylesheet.headers.get("content-type")).toContain("text/css");

    const { body } = await app.client.request("GET /api/products");
    expect(body.items.length).toBeGreaterThan(0);
    expect(app.ctx.stockAlerts).toEqual([]);
    expect(app.clientEnv).toEqual({
      FREE_SHIPPING_THRESHOLD_YEN: 5000,
      SUPPORT_URL: "https://catalog.example/help",
    });
    expect(app.ctx.env.FREE_SHIPPING_THRESHOLD_YEN).toBe(5000);
  });
});
