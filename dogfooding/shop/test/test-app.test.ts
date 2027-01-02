import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

describe("shop through createTestApp", () => {
  it("redirects URL variants and rejects undeclared search keys", async () => {
    const app = await createTestApp({
      baseUrl: "https://corner-shop.example",
      clientIp: "203.0.113.99",
      env: { NODE_ENV: "test" },
    });
    const trailing = await app.request("/products/?category=kitchen");
    expect(trailing.status).toBe(308);
    expect(trailing.headers.get("location")).toBe("/products?category=kitchen");
    const doubled = await app.request("http://localhost//products?category=bags");
    expect(doubled.status).toBe(308);
    expect(doubled.headers.get("location")).toBe("/products?category=bags");
    const strict = await app.request("/products?utm_source=newsletter");
    expect(strict.status).toBe(400);
    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);
  });

  it("serves cached product pages until checkout invalidates them", async () => {
    const app = await createTestApp({
      baseUrl: "https://corner-shop.example",
      clientIp: "203.0.113.99",
      env: { NODE_ENV: "test" },
    });
    const before = await (await app.request("/products/canvas-tote")).text();
    expect(before).toContain("14 available");
    const listing = await (await app.request("/products?category=bags")).text();
    expect(listing).toContain('\\"stock\\":14');

    await app.client.request("POST /api/login", {
      body: { email: "mina@corner-shop.example", password: "awning" },
    });
    const placed = await app.client.request("POST /api/orders", {
      body: {
        address: "1 Corner Lane",
        items: [{ qty: 1, slug: "canvas-tote" }],
        name: "Mina",
      },
      idempotencyKey: "test-app-checkout-1",
    });
    expect(placed.body.status).toBe("placed");

    const after = await (await app.request("/products/canvas-tote")).text();
    expect(after).toContain("13 available");
    const relisted = await (await app.request("/products?category=bags")).text();
    expect(relisted).toContain('\\"stock\\":13');

    const cancelled = await app.client.request("POST /api/orders/[id]/cancel", {
      params: { id: placed.body.id },
    });
    expect(cancelled.body.status).toBe("cancelled");
    const restocked = await (await app.request("/products/canvas-tote")).text();
    expect(restocked).toContain("14 available");
    await app.drainAfter();
  });
});
