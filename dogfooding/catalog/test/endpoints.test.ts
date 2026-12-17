import { describe, expect, it } from "vitest";
import { call, makeApp } from "./test-helpers.ts";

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
    expect(body.total).toBe(24);
    expect(body.items).toHaveLength(24);
  });

  it("filters by repeated category parameters", async () => {
    const body = await list("/api/products?category=kitchen&category=lighting");
    expect(body.total).toBe(12);
  });

  it("filters by a single category", async () => {
    const body = await list("/api/products?category=textiles");
    expect(body.items.map((item) => item.slug)).toEqual([
      "linen-cushion",
      "wool-throw",
      "linen-curtain",
      "linen-table-runner",
      "wool-rug",
    ]);
  });

  it("filters by material", async () => {
    const body = await list("/api/products?material=oak");
    expect(body.total).toBe(5);
  });

  it("filters by coerced maxPrice", async () => {
    const body = await list("/api/products?maxPrice=4000");
    expect(body.items.map((item) => item.slug)).toEqual([
      "stoneware-mug",
      "linen-cushion",
      "steel-bookend",
      "ceramic-dinner-plate",
      "glass-storage-jar",
    ]);
  });

  it("filters by coerced inStock", async () => {
    const inStock = await list("/api/products?inStock=true");
    expect(inStock.total).toBe(22);
    expect(inStock.items.map((item) => item.slug)).not.toContain("glass-carafe");
    const unfiltered = await list("/api/products?inStock=false");
    expect(unfiltered.total).toBe(24);
  });

  it("filters by name search, case-insensitively", async () => {
    const body = await list("/api/products?q=LAMP");
    expect(body.total).toBe(5);
  });

  it("combines filters", async () => {
    const body = await list(
      "/api/products?category=lighting&category=furniture&material=oak&maxPrice=20000&inStock=true&q=lamp",
    );
    expect(body.items.map((item) => item.slug)).toEqual(["oak-desk-lamp"]);
  });

  it("filters by subcategory inside its parent category", async () => {
    const body = await list("/api/products?subcategory=tableware");
    expect(body.items.map((item) => item.slug)).toEqual([
      "stoneware-mug",
      "glass-carafe",
      "ceramic-dinner-plate",
      "glass-storage-jar",
    ]);
    const kitchen = await list("/api/products?category=kitchen");
    expect(kitchen.total).toBe(7);
  });

  it("filters by price band and by minimum price", async () => {
    expect((await list("/api/products?priceBand=under-5000")).total).toBe(8);
    expect((await list("/api/products?priceBand=5000-9999")).total).toBe(7);
    expect((await list("/api/products?priceBand=10000-19999")).total).toBe(5);
    const top = await list("/api/products?priceBand=20000-plus");
    expect(top.items.map((item) => item.slug)).toEqual([
      "oak-side-table",
      "oak-bookshelf",
      "wool-rug",
      "oak-wardrobe",
    ]);
    expect((await list("/api/products?minPrice=20000")).total).toBe(4);
    expect((await list("/api/products?minPrice=5000&maxPrice=9999")).total).toBe(7);
  });

  it("sorts by price, rating, name, and featured order", async () => {
    const asc = await list("/api/products?sort=price-asc");
    expect(asc.items[0]?.slug).toBe("glass-storage-jar");
    expect(asc.items.at(-1)?.slug).toBe("oak-wardrobe");
    const desc = await list("/api/products?sort=price-desc");
    expect(desc.items[0]?.slug).toBe("oak-wardrobe");
    expect(desc.items.at(-1)?.slug).toBe("glass-storage-jar");
    const rating = await list("/api/products?sort=rating");
    expect(rating.items[0]?.slug).toBe("cast-iron-skillet");
    const name = await list("/api/products?sort=name");
    expect(name.items[0]?.slug).toBe("cast-iron-skillet");
    expect(name.items.at(-1)?.slug).toBe("wool-throw");
    const featured = await list("/api/products?sort=featured");
    expect(featured.items[0]?.slug).toBe("stoneware-mug");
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

  it("rejects an unknown subcategory, price band, and sort order", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/products?subcategory=outdoor")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?priceBand=cheap")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?sort=random")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?minPrice=-1")).status).toBe(400);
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
    const body = (await response.json()) as {
      category: string;
      categoryName: string;
      price: number;
      slug: string;
      subcategory: string;
      subcategoryName: string;
    };
    expect(body.slug).toBe("stoneware-mug");
    expect(body.category).toBe("kitchen");
    expect(body.subcategory).toBe("tableware");
    expect(body.categoryName).toBe("Kitchen");
    expect(body.subcategoryName).toBe("Tableware");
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
