import { describe, expect, it } from "vitest";
import {
  categoryTrail,
  categoryTree,
  priceBandOf,
  products as seedProducts,
  productsInCategory,
  sortedCategories,
} from "../data.ts";
import config from "../kamski.config.ts";
import { createCtx } from "../kamski.server.ts";

describe("app config", () => {
  it("declares the site, client navigation, and OpenAPI without kv bindings", () => {
    expect(config.title).toBe("Product Catalog");
    expect(config.site).toBe("https://catalog.example");
    expect(config.clientNavigation).toBe(true);
    expect(config.openapi?.title).toBe("Product Catalog API");
    expect(config.csp).toEqual({
      directives: {
        "block-all-mixed-content": true,
        "img-src": ["'self'", "data:", "blob:"],
        "worker-src": ["'none'"],
      },
    });
    expect(config.cloudflare?.kvBindings ?? []).toEqual([]);
  });
});

describe("createCtx", () => {
  it("copies the seed products so callers cannot mutate the seeds", () => {
    const ctx = createCtx();
    expect(ctx.products).toHaveLength(24);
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

describe("category hierarchy", () => {
  it("derives the parent category and names for every product", () => {
    expect(sortedCategories()).toHaveLength(15);
    const tree = categoryTree(seedProducts);
    expect(tree.map((node) => node.entry.id)).toEqual([
      "kitchen",
      "lighting",
      "furniture",
      "textiles",
      "decor",
    ]);
    expect(tree.map((node) => node.count)).toEqual([7, 5, 3, 5, 4]);
    expect(tree[0]?.children.map((child) => child.id)).toEqual(["cookware", "tableware"]);
    const leaf = categoryTrail("tableware");
    expect(leaf?.parent?.id).toBe("kitchen");
    expect(leaf?.children).toEqual([]);
    const top = categoryTrail("kitchen");
    expect(top?.parent).toBeUndefined();
    expect(top?.children.map((child) => child.id)).toEqual(["cookware", "tableware"]);
    expect(categoryTrail("outdoor")).toBeUndefined();
    expect(productsInCategory(seedProducts, "kitchen")).toHaveLength(7);
    expect(productsInCategory(seedProducts, "tableware")).toHaveLength(4);
    expect(productsInCategory(seedProducts, "outdoor")).toEqual([]);
    for (const product of seedProducts) {
      expect(product.categoryName.length).toBeGreaterThan(0);
      expect(product.subcategoryName.length).toBeGreaterThan(0);
    }
  });

  it("places prices in their bands at the boundaries", () => {
    expect(priceBandOf(0)).toBe("under-5000");
    expect(priceBandOf(4999)).toBe("under-5000");
    expect(priceBandOf(5000)).toBe("5000-9999");
    expect(priceBandOf(9999)).toBe("5000-9999");
    expect(priceBandOf(10000)).toBe("10000-19999");
    expect(priceBandOf(19999)).toBe("10000-19999");
    expect(priceBandOf(20000)).toBe("20000-plus");
  });
});
