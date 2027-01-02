import { describe, expect, it } from "vitest";
import { call, makeApp } from "./test-helpers.ts";

function nativeForm(slug: string, body: string): Request {
  return new Request(`http://localhost/api/products/${slug}/stock-alert`, {
    body,
    headers: {
      accept: "text/html",
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
    },
    method: "POST",
  });
}

describe("stock alert form endpoint", () => {
  it("records a native form submission and redirects back to the product", async () => {
    const app = makeApp();
    const response = await app.dispatch(
      nativeForm("glass-carafe", "email=mina%40example.com"),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/products/glass-carafe");
    expect(app.ctx.stockAlerts).toEqual([
      { email: "mina@example.com", slug: "glass-carafe" },
    ]);
  });

  it("answers an unknown product with an HTML error page", async () => {
    const app = makeApp();
    const response = await app.dispatch(nativeForm("teapot", "email=mina%40example.com"));
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("product_not_found");
    expect(app.ctx.stockAlerts).toEqual([]);
  });

  it("answers a malformed email with an HTML error page", async () => {
    const app = makeApp();
    const response = await app.dispatch(nativeForm("glass-carafe", "email=not-an-email"));
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("The submission was not accepted.");
    expect(app.ctx.stockAlerts).toEqual([]);
  });

  it("refuses the fetch transport because the endpoint is form-only", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/products/glass-carafe/stock-alert", {
      body: { email: "mina@example.com" },
    });
    expect(response.status).toBe(403);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("transport_not_accepted");
    expect(app.ctx.stockAlerts).toEqual([]);
  });
});
