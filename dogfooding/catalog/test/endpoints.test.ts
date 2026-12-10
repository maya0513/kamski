import { describe, expect, it } from "vitest";
import { call, makeApp } from "./helpers.ts";

interface ListBody {
  items: { slug: string }[];
  total: number;
}

async function list(path: string): Promise<ListBody> {
  const app = makeApp();
  const response = await call(app, "GET", path);
  expect(response.status).toBe(200);
  return (await response.json()) as ListBody;
}

describe("product search endpoint", () => {
  it("lists every product without filters", async () => {
    const body = await list("/api/products");
    expect(body.total).toBe(13);
    expect(body.items).toHaveLength(13);
  });

  it("filters by repeated category parameters", async () => {
    const body = await list("/api/products?category=kitchen&category=lighting");
    expect(body.total).toBe(6);
  });

  it("filters by a single category", async () => {
    const body = await list("/api/products?category=textiles");
    expect(body.items.map((item) => item.slug)).toEqual([
      "linen-cushion",
      "wool-throw",
      "linen-curtain",
    ]);
  });

  it("filters by material", async () => {
    const body = await list("/api/products?material=oak");
    expect(body.total).toBe(3);
  });

  it("filters by coerced maxPrice", async () => {
    const body = await list("/api/products?maxPrice=4000");
    expect(body.items.map((item) => item.slug)).toEqual([
      "stoneware-mug",
      "linen-cushion",
      "steel-bookend",
    ]);
  });

  it("filters by coerced inStock", async () => {
    const inStock = await list("/api/products?inStock=true");
    expect(inStock.total).toBe(11);
    expect(inStock.items.map((item) => item.slug)).not.toContain("glass-carafe");
    const unfiltered = await list("/api/products?inStock=false");
    expect(unfiltered.total).toBe(13);
  });

  it("filters by name search, case-insensitively", async () => {
    const body = await list("/api/products?q=LAMP");
    expect(body.total).toBe(3);
  });

  it("combines filters", async () => {
    const body = await list(
      "/api/products?category=lighting&category=furniture&material=oak&maxPrice=20000&inStock=true&q=lamp",
    );
    expect(body.items.map((item) => item.slug)).toEqual(["oak-desk-lamp"]);
  });

  it("rejects an unknown category with a validation error", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/products?category=outdoor");
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
  });

  it("rejects an unknown material", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/products?material=plastic");
    expect(response.status).toBe(400);
  });

  it("rejects a non-numeric or negative maxPrice", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/products?maxPrice=cheap")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?maxPrice=-1")).status).toBe(400);
  });

  it("rejects a non-boolean inStock", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/products?inStock=maybe")).status).toBe(400);
  });
});

describe("product detail endpoint", () => {
  it("returns one product by slug", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/products/stoneware-mug");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { category: string; price: number; slug: string };
    expect(body.slug).toBe("stoneware-mug");
    expect(body.category).toBe("kitchen");
    expect(body.price).toBe(2400);
  });

  it("answers 404 for an unknown product", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/products/teapot");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "product_not_found" });
  });

  it("answers 404 for unknown paths", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/nope");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});
