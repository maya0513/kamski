import { describe, expect, it } from "vitest";
import {
  categoryPage,
  categoryTrail,
  categoryTree,
  paginateProducts,
  priceBandOf,
  products as seedProducts,
  productsInCategory,
  sortedCategories,
} from "../data.ts";
import config from "../kamski.config.ts";
import { createCtx } from "../kamski.server.ts";

describe("app config", () => {
  it("declares the site, swap navigation, and OpenAPI without kv bindings", () => {
    expect(config.title).toBe("Product Catalog");
    expect(config.site).toBe("https://catalog.example");
    expect(config.swapNavigation).toBe(true);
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
    expect(ctx.products).toHaveLength(3864);
    const first = ctx.products[0];
    if (first === undefined) {
      throw new Error("expected a product");
    }
    first.stock = 999;
    expect(seedProducts[0]?.stock).toBe(32);
    expect(createCtx().products[0]?.stock).toBe(32);
  });

  it("expands the seed lines into thousands of variants with unique slugs and names", () => {
    const slugs = seedProducts.map((product) => product.slug);
    expect(new Set(slugs).size).toBe(3864);
    const names = seedProducts.map((product) => product.name);
    expect(new Set(names).size).toBe(3864);
    const categories = new Set(seedProducts.map((product) => product.category));
    expect(categories.size).toBe(5);
    const materials = new Set(seedProducts.map((product) => product.material));
    expect(materials.size).toBe(7);
    expect(seedProducts.filter((product) => product.featured)).toHaveLength(4);
    expect(seedProducts.filter((product) => product.stock === 0)).toHaveLength(421);
    expect(Math.min(...seedProducts.map((product) => product.price))).toBe(1400);
    expect(Math.max(...seedProducts.map((product) => product.price))).toBe(95100);
    expect(Math.min(...seedProducts.map((product) => product.rating))).toBe(3.8);
    expect(Math.max(...seedProducts.map((product) => product.rating))).toBe(5);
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
    expect(tree.map((node) => node.count)).toEqual([1127, 805, 483, 805, 644]);
    expect(tree[0]?.children.map((child) => child.id)).toEqual(["cookware", "tableware"]);
    const leaf = categoryTrail("tableware");
    expect(leaf?.parent?.id).toBe("kitchen");
    expect(leaf?.children).toEqual([]);
    const top = categoryTrail("kitchen");
    expect(top?.parent).toBeUndefined();
    expect(top?.children.map((child) => child.id)).toEqual(["cookware", "tableware"]);
    expect(categoryTrail("outdoor")).toBeUndefined();
    expect(productsInCategory(seedProducts, "kitchen")).toHaveLength(1127);
    expect(productsInCategory(seedProducts, "tableware")).toHaveLength(644);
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

describe("variant generation", () => {
  it("derives each variant deterministically from its seed line", () => {
    const variant = seedProducts.find(
      (product) => product.slug === "stoneware-mug-amber-plain-small",
    );
    expect(variant).toEqual({
      category: "kitchen",
      categoryName: "Kitchen",
      description:
        "A heavy stoneware mug with a matte glaze that keeps coffee warm through a meeting. This variant is finished in amber with a plain surface, in the small size.",
      featured: false,
      image: "stoneware-mug.png",
      material: "ceramic",
      name: "Stoneware mug — Amber, plain, small",
      price: 1800,
      rating: 4.8,
      slug: "stoneware-mug-amber-plain-small",
      stock: 38,
      subcategory: "tableware",
      subcategoryName: "Tableware",
    });
    expect(seedProducts[24]?.slug).toBe("stoneware-mug-amber-plain-small");
    expect(seedProducts.at(-1)?.slug).toBe("ceramic-planter-terracotta-striped-extra-large");
  });

  it("paginates a catalog and a category into fixed-size pages", () => {
    expect(paginateProducts([], 1, 24)).toEqual({
      items: [],
      page: 1,
      perPage: 24,
      total: 0,
      totalPages: 0,
    });
    const last = paginateProducts(seedProducts, 161, 24);
    expect(last.total).toBe(3864);
    expect(last.totalPages).toBe(161);
    expect(last.items).toHaveLength(24);
    expect(paginateProducts(seedProducts, 162, 24).items).toEqual([]);
    const tables = categoryPage(seedProducts, "tables", 4);
    expect(tables.total).toBe(161);
    expect(tables.totalPages).toBe(4);
    expect(tables.perPage).toBe(48);
    expect(tables.items).toHaveLength(17);
  });
});
