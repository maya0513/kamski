import { describe, expect, it } from "vitest";
import { call, makeApp } from "./test-helpers.ts";

interface ListBody {
  items: { price: number; slug: string }[];
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

async function list(path: string): Promise<ListBody> {
  const app = makeApp();
  const response = await call(app, "GET", path);
  expect(response.status).toBe(200);
  return (await response.json()) as ListBody;
}

describe("product search endpoint", () => {
  it("returns the first page of the whole catalog without filters", async () => {
    const body = await list("/api/products");
    expect(body.total).toBe(3864);
    expect(body.page).toBe(1);
    expect(body.perPage).toBe(24);
    expect(body.totalPages).toBe(161);
    expect(body.items).toHaveLength(24);
    expect(body.items[0]?.slug).toBe("stoneware-mug");
    expect(body.items.at(-1)?.slug).toBe("ceramic-planter");
  });

  it("paginates through the catalog and past its end", async () => {
    const second = await list("/api/products?page=2");
    expect(second.page).toBe(2);
    expect(second.items[0]?.slug).toBe("stoneware-mug-amber-plain-small");
    const last = await list("/api/products?page=161");
    expect(last.items).toHaveLength(24);
    expect(last.items.at(-1)?.slug).toBe("ceramic-planter-terracotta-striped-extra-large");
    const wide = await list("/api/products?perPage=100&page=39");
    expect(wide.perPage).toBe(100);
    expect(wide.totalPages).toBe(39);
    expect(wide.items).toHaveLength(64);
    const single = await list("/api/products?perPage=1&page=3864");
    expect(single.totalPages).toBe(3864);
    expect(single.items.map((item) => item.slug)).toEqual([
      "ceramic-planter-terracotta-striped-extra-large",
    ]);
    const beyond = await list("/api/products?page=162");
    expect(beyond.total).toBe(3864);
    expect(beyond.totalPages).toBe(161);
    expect(beyond.items).toEqual([]);
  });

  it("filters by repeated category parameters", async () => {
    const body = await list("/api/products?category=kitchen&category=lighting");
    expect(body.total).toBe(1932);
    expect(body.items).toHaveLength(24);
  });

  it("filters by a single category, seeds first", async () => {
    const body = await list("/api/products?category=textiles");
    expect(body.total).toBe(805);
    expect(body.items.slice(0, 6).map((item) => item.slug)).toEqual([
      "linen-cushion",
      "wool-throw",
      "linen-curtain",
      "linen-table-runner",
      "wool-rug",
      "linen-cushion-amber-plain-small",
    ]);
  });

  it("filters by material", async () => {
    const body = await list("/api/products?material=oak");
    expect(body.total).toBe(805);
  });

  it("filters by coerced maxPrice", async () => {
    const body = await list("/api/products?maxPrice=4000");
    expect(body.total).toBe(725);
    expect(body.items.slice(0, 6).map((item) => item.slug)).toEqual([
      "stoneware-mug",
      "linen-cushion",
      "steel-bookend",
      "ceramic-dinner-plate",
      "glass-storage-jar",
      "stoneware-mug-amber-plain-small",
    ]);
    for (const item of body.items) {
      expect(item.price).toBeLessThanOrEqual(4000);
    }
  });

  it("filters by coerced inStock", async () => {
    const inStock = await list("/api/products?inStock=true");
    expect(inStock.total).toBe(3443);
    expect(inStock.items.map((item) => item.slug)).not.toContain("glass-carafe");
    const unfiltered = await list("/api/products?inStock=false");
    expect(unfiltered.total).toBe(3864);
  });

  it("filters by name search, case-insensitively, across variants", async () => {
    expect((await list("/api/products?q=LAMP")).total).toBe(805);
    expect((await list("/api/products?q=amber")).total).toBe(384);
    expect((await list("/api/products?q=extra%20large")).total).toBe(960);
    const exact = await list("/api/products?q=Stoneware%20mug%20%E2%80%94%20Amber%2C%20plain");
    expect(exact.total).toBe(4);
    expect(exact.items.map((item) => item.slug)).toEqual([
      "stoneware-mug-amber-plain-small",
      "stoneware-mug-amber-plain-medium",
      "stoneware-mug-amber-plain-large",
      "stoneware-mug-amber-plain-extra-large",
    ]);
    const none = await list("/api/products?q=teapot");
    expect(none.total).toBe(0);
    expect(none.totalPages).toBe(0);
    expect(none.items).toEqual([]);
  });

  it("combines filters", async () => {
    const body = await list(
      "/api/products?category=lighting&category=furniture&material=oak&maxPrice=20000&inStock=true&q=lamp",
    );
    expect(body.total).toBe(134);
    expect(body.items[0]?.slug).toBe("oak-desk-lamp");
  });

  it("filters by subcategory inside its parent category", async () => {
    const body = await list("/api/products?subcategory=tableware");
    expect(body.total).toBe(644);
    expect(body.items.slice(0, 3).map((item) => item.slug)).toEqual([
      "stoneware-mug",
      "glass-carafe",
      "ceramic-dinner-plate",
    ]);
    const kitchen = await list("/api/products?category=kitchen");
    expect(kitchen.total).toBe(1127);
  });

  it("filters by price band and by minimum price", async () => {
    expect((await list("/api/products?priceBand=under-5000")).total).toBe(1010);
    expect((await list("/api/products?priceBand=5000-9999")).total).toBe(1124);
    expect((await list("/api/products?priceBand=10000-19999")).total).toBe(919);
    const top = await list("/api/products?priceBand=20000-plus");
    expect(top.total).toBe(811);
    expect(top.items.slice(0, 4).map((item) => item.slug)).toEqual([
      "oak-side-table",
      "oak-bookshelf",
      "wool-rug",
      "oak-wardrobe",
    ]);
    expect((await list("/api/products?minPrice=20000")).total).toBe(811);
    expect((await list("/api/products?minPrice=5000&maxPrice=9999")).total).toBe(1124);
  });

  it("sorts by price, rating, name, and featured order across pages", async () => {
    const asc = await list("/api/products?sort=price-asc");
    expect(asc.items[0]?.slug).toBe("glass-storage-jar-amber-ribbed-small");
    const ascLast = await list("/api/products?sort=price-asc&page=161");
    expect(ascLast.items.at(-1)?.slug).toBe("oak-wardrobe-ivory-striped-extra-large");
    const desc = await list("/api/products?sort=price-desc");
    expect(desc.items[0]?.slug).toBe("oak-wardrobe-charcoal-striped-extra-large");
    const descLast = await list("/api/products?sort=price-desc&page=161");
    expect(descLast.items.at(-1)?.slug).toBe("glass-storage-jar-terracotta-striped-small");
    const rating = await list("/api/products?sort=rating");
    expect(rating.items[0]?.slug).toBe("cast-iron-skillet-amber-plain-medium");
    const name = await list("/api/products?sort=name");
    expect(name.items[0]?.slug).toBe("cast-iron-skillet");
    const nameLast = await list("/api/products?sort=name&page=161");
    expect(nameLast.items.at(-1)?.slug).toBe("wool-throw-terracotta-striped-small");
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

  it("rejects out-of-range pagination parameters", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/products?page=0")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?page=1.5")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?page=first")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?perPage=0")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?perPage=101")).status).toBe(400);
    expect((await call(app, "GET", "/api/products?perPage=many")).status).toBe(400);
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

  it("returns one generated variant by slug", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/products/stoneware-mug-amber-plain-small");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      name: string;
      price: number;
      rating: number;
      stock: number;
    };
    expect(body.name).toBe("Stoneware mug — Amber, plain, small");
    expect(body.price).toBe(1800);
    expect(body.rating).toBe(4.8);
    expect(body.stock).toBe(38);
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
