import { describe, expect, it } from "vite-plus/test";
import { call, makeApp } from "./test-helpers.ts";

const PARTNER = "https://partner.example";

describe("catalog partner cors", () => {
  it("answers partner preflight from the declaration", async () => {
    const app = makeApp();
    const response = await call(app, "OPTIONS", "/api/products", {
      headers: { "access-control-request-method": "GET", origin: PARTNER },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(PARTNER);
    expect(response.headers.get("access-control-allow-methods")).toBe("GET");
    expect(response.headers.get("access-control-max-age")).toBe("600");
  });

  it("serves the product list and detail to the partner origin", async () => {
    const app = makeApp();
    const list = await call(app, "GET", "/api/products?perPage=1", {
      headers: { origin: PARTNER },
    });
    expect(list.status).toBe(200);
    expect(list.headers.get("access-control-allow-origin")).toBe(PARTNER);
    expect(list.headers.get("access-control-expose-headers")).toBe("x-request-id");
    const detail = await call(app, "GET", "/api/products/stoneware-mug", {
      headers: { origin: PARTNER },
    });
    expect(detail.status).toBe(200);
    expect(detail.headers.get("access-control-allow-origin")).toBe(PARTNER);
  });

  it("refuses undeclared origins and keeps same-origin calls working", async () => {
    const app = makeApp();
    const refused = await call(app, "GET", "/api/products", {
      headers: { origin: "https://evil.example" },
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "cors_forbidden" });
    expect(refused.headers.get("access-control-allow-origin")).toBeNull();
    const sameOrigin = await call(app, "GET", "/api/products?perPage=1");
    expect(sameOrigin.status).toBe(200);
    expect(sameOrigin.headers.get("access-control-allow-origin")).toBeNull();
  });
});
