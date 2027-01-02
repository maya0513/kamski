// @vitest-environment happy-dom
import { loadContext, loadProps } from "@kamski-js/frontend/testing";
import { ImageContext } from "@kamski-js/frontend";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { imageManifest } from "#kamski/images";
import ProductsPage, { page } from "../routes/products/index.tsx";
import { makeApp } from "./test-helpers.ts";

const load = page.load as NonNullable<typeof page.load>;

async function search(searchParams: {
  category: string[];
  q: string;
  sort: "featured" | "name" | "price-asc" | "price-desc";
}) {
  const ctx = makeApp().ctx;
  return loadProps(await load(loadContext(ctx, { searchParams })));
}

describe("shop product searchParams", () => {
  it("collects repeated categories and matches the search text", async () => {
    const props = await search({ category: ["kitchen", "bags"], q: "  ", sort: "featured" });
    expect(props.products.map((product) => product.slug)).toEqual(["canvas-tote", "enamel-mug"]);
    expect(props.categories).toEqual([
      "bags",
      "experiences",
      "furniture",
      "home",
      "kitchen",
      "stationery",
    ]);
    const queried = await search({ category: [], q: "LAMP", sort: "featured" });
    expect(queried.products.map((product) => product.slug)).toEqual(["brass-lamp"]);
  });

  it("sorts by name and by price in both directions", async () => {
    const byName = await search({ category: [], q: "", sort: "name" });
    expect(byName.products[0]?.slug).toBe("brass-lamp");
    const ascending = await search({ category: [], q: "", sort: "price-asc" });
    expect(ascending.products.map((product) => product.price)).toEqual([
      1200, 1800, 2400, 6000, 7200, 9800,
    ]);
    const descending = await search({ category: [], q: "", sort: "price-desc" });
    expect(descending.products[0]?.slug).toBe("wooden-stool");
  });

  it("renders the empty state and category links from the declaration", async () => {
    const props = await search({ category: ["kitchen"], q: "teapot", sort: "featured" });
    const html = renderToString(
      <ImageContext.Provider value={imageManifest}>
        <ProductsPage {...props} locale="en" params={{}} pathname="/products" searchParams={{ category: ["kitchen"], q: "teapot", sort: "featured" }} />
      </ImageContext.Provider>,
    );
    expect(html).toContain("No products match that filter.");
    expect(html).toContain('href="/products?category=kitchen"');
    expect(html).toContain("Showing 0 of 6 products.");
  });

  it("tags the cached listing with exactly the displayed products", async () => {
    const ctx = makeApp().ctx;
    const result = await load(
      loadContext(ctx, { searchParams: { category: ["kitchen"], q: "", sort: "featured" } }),
    );
    expect(result).toMatchObject({ kamskiLoadResult: "cache-tags" });
    const tags = result.tags;
    expect(tags).toHaveLength(1);
    expect(JSON.stringify(tags)).toContain("enamel-mug");
    expect(page.cache).toEqual({
      ttlSeconds: 60,
      varyQuery: ["category", "q", "sort"],
    });
  });

  it("rejects undeclared search keys and applies declared defaults", () => {
    const schema = page.searchParams as NonNullable<typeof page.searchParams>;
    expect(schema.run({})).toEqual({
      ok: true,
      value: { category: [], q: "", sort: "featured" },
    });
    const rejected = schema.run({ utm_source: "newsletter" });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.issues[0]?.message).toContain("utm_source");
    }
  });
});
