import { describe, expect, it } from "vitest";
import { products as seedProducts } from "../data.ts";
import config from "../kamski.config.ts";
import { createCtx } from "../kamski.server.ts";

describe("app config", () => {
  it("declares the site, client navigation, and OpenAPI without kv bindings", () => {
    expect(config.title).toBe("Product Catalog");
    expect(config.site).toBe("https://catalog.example");
    expect(config.clientNavigation).toBe(true);
    expect(config.openapi?.title).toBe("Product Catalog API");
    expect(config.cloudflare?.kvBindings ?? []).toEqual([]);
  });
});

describe("createCtx", () => {
  it("copies the seed products so callers cannot mutate the seeds", () => {
    const ctx = createCtx();
    expect(ctx.products).toHaveLength(13);
    const first = ctx.products[0];
    if (first === undefined) {
      throw new Error("expected a product");
    }
    first.stock = 999;
    expect(seedProducts[0]?.stock).toBe(32);
    expect(createCtx().products[0]?.stock).toBe(32);
  });

  it("seeds at least eight products across several categories with unique slugs", () => {
    const slugs = seedProducts.map((product) => product.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const categories = new Set(seedProducts.map((product) => product.category));
    expect(categories.size).toBe(5);
    const materials = new Set(seedProducts.map((product) => product.material));
    expect(materials.size).toBeGreaterThan(1);
  });
});
