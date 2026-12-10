// @vitest-environment happy-dom
import { isNotFoundResult, loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { createCtx } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import Layout from "../routes/_layout.tsx";
import HomePage, { load as homeLoad } from "../routes/index.tsx";
import ProductsPage, { load as productsLoad } from "../routes/products/index.tsx";
import ProductPage, { getStaticPaths, load as productLoad } from "../routes/products/[slug].tsx";
import { loadContext } from "./helpers.ts";

describe("home page", () => {
  it("loads featured products and renders them", () => {
    const ctx = createCtx();
    const props = loadProps(homeLoad(loadContext({ ctx })));
    expect(props.total).toBe(13);
    expect(props.featured.map((product) => product.slug)).toEqual([
      "stoneware-mug",
      "oak-desk-lamp",
      "oak-side-table",
      "ceramic-vase",
    ]);
    const html = renderToString(<HomePage {...props} />);
    expect(html).toContain("Product Catalog");
    expect(html).toContain("Stoneware mug");
    expect(html).toContain("/images/catalog-hero.png");
    expect(html).toContain("/products/ceramic-vase");
  });
});

describe("product pages", () => {
  it("expands one static path per product from the ctx", () => {
    const paths = getStaticPaths({ ctx: createCtx() });
    expect(paths).toHaveLength(13);
    expect(paths[0]).toEqual({ params: { slug: "stoneware-mug" } });
  });

  it("renders an in-stock product detail page", () => {
    const ctx = createCtx();
    const props = loadProps(productLoad(loadContext({ ctx, params: { slug: "oak-desk-lamp" } })));
    const html = renderToString(<ProductPage {...props} />);
    expect(html).toContain("Oak desk lamp");
    expect(html).toContain("lighting");
    expect(html).toContain("7 in stock");
    expect(html).toContain("/images/oak-desk-lamp.png");
  });

  it("renders the out-of-stock branch", () => {
    const ctx = createCtx();
    const props = loadProps(productLoad(loadContext({ ctx, params: { slug: "glass-carafe" } })));
    const html = renderToString(<ProductPage {...props} />);
    expect(html).toContain("Out of stock");
  });

  it("answers notFound for an unknown product", () => {
    const ctx = createCtx();
    const result = productLoad(loadContext({ ctx, params: { slug: "teapot" } }));
    expect(isNotFoundResult(result)).toBe(true);
  });

  it("renders the catalog page with the filter island", () => {
    const ctx = createCtx();
    const props = loadProps(productsLoad(loadContext({ ctx })));
    expect(props.products).toHaveLength(13);
    const html = renderToString(<ProductsPage {...props} />);
    expect(html).toContain("Product catalog");
    expect(html).toContain("13 products shown");
    expect(html).toContain("Steel bookend");
  });
});

describe("shell pages", () => {
  it("renders the custom 404 page and the layout", () => {
    expect(renderToString(<NotFoundPage />)).toContain("404 — not in the catalog");
    const html = renderToString(
      <Layout params={{}} slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain("/style.css");
    expect(html).toContain('href="/products"');
  });
});
