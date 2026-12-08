import { describe, expect, it } from "vitest";
import { call, makeApp } from "./helpers.ts";

describe("health endpoint", () => {
  it("reports catalog sizes", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ products: 6, specimens: 9, status: "ok" });
  });

  it("answers 404 for unknown paths", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/nope");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});

describe("specimen catalog endpoints", () => {
  it("lists every specimen without filters", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: unknown[]; total: number };
    expect(body.total).toBe(9);
    expect(body.items).toHaveLength(9);
  });

  it("filters by repeated era parameters", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens?era=Triassic&era=Jurassic");
    const body = (await response.json()) as { total: number };
    expect(body.total).toBe(5);
  });

  it("filters by diet", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens?diet=carnivore");
    const body = (await response.json()) as { total: number };
    expect(body.total).toBe(4);
  });

  it("filters by coerced maxLength", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens?maxLength=3");
    const body = (await response.json()) as { items: { slug: string }[]; total: number };
    expect(body.total).toBe(3);
    expect(body.items.map((item) => item.slug)).toContain("archaeopteryx");
  });

  it("filters by name search, case-insensitively", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens?q=SAURUS");
    const body = (await response.json()) as { total: number };
    expect(body.total).toBe(5);
  });

  it("combines filters", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens?era=Cretaceous&diet=herbivore");
    const body = (await response.json()) as { items: { slug: string }[]; total: number };
    expect(body.total).toBe(2);
    expect(body.items.map((item) => item.slug).sort()).toEqual(["ankylosaurus", "triceratops"]);
  });

  it("rejects an invalid diet with a validation error", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens?diet=vegan");
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("validation_failed");
  });

  it("rejects a non-numeric maxLength", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens?maxLength=big");
    expect(response.status).toBe(400);
  });

  it("returns one specimen by slug", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens/tyrannosaurus");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { latin: string; slug: string };
    expect(body.slug).toBe("tyrannosaurus");
    expect(body.latin).toBe("Tyrannosaurus rex");
  });

  it("answers 404 for an unknown specimen", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/specimens/mosasaurus");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "specimen_not_found" });
  });
});

describe("research pagination endpoint", () => {
  it("defaults to page 1 with three per page", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/research/specimens");
    const body = (await response.json()) as {
      items: unknown[];
      page: number;
      perPage: number;
      total: number;
    };
    expect(body.page).toBe(1);
    expect(body.perPage).toBe(3);
    expect(body.total).toBe(9);
    expect(body.items).toHaveLength(3);
  });

  it("pages through the catalog", async () => {
    const app = makeApp();
    const page2 = await call(app, "GET", "/api/research/specimens?page=2&perPage=4");
    const body2 = (await page2.json()) as { items: { slug: string }[] };
    expect(body2.items).toHaveLength(4);
    expect(body2.items[0]?.slug).toBe("stegosaurus");
    const page3 = await call(app, "GET", "/api/research/specimens?page=3&perPage=4");
    const body3 = (await page3.json()) as { items: unknown[] };
    expect(body3.items).toHaveLength(1);
  });

  it("rejects out-of-range pagination", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/research/specimens?page=0")).status).toBe(400);
    expect((await call(app, "GET", "/api/research/specimens?perPage=51")).status).toBe(400);
    expect((await call(app, "GET", "/api/research/specimens?page=two")).status).toBe(400);
  });
});

describe("cart quote endpoint", () => {
  it("prices known products", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/cart/quote", {
      body: {
        items: [
          { qty: 2, slug: "plush-trex" },
          { qty: 1, slug: "field-guide" },
        ],
      },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { lines: { lineTotal: number }[]; total: number };
    expect(body.total).toBe(3800 * 2 + 2600);
    expect(body.lines[0]?.lineTotal).toBe(7600);
  });

  it("prices an empty cart as zero", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/cart/quote", { body: { items: [] } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ lines: [], total: 0 });
  });

  it("rejects unknown products", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 1, slug: "real-dinosaur" }] },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "unknown_product", slug: "real-dinosaur" });
  });

  it("rejects fractional or zero quantities", async () => {
    const app = makeApp();
    const fractional = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 1.5, slug: "plush-trex" }] },
    });
    expect(fractional.status).toBe(400);
    const zero = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 0, slug: "plush-trex" }] },
    });
    expect(zero.status).toBe(400);
  });
});
