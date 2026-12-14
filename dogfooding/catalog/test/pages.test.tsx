// @vitest-environment happy-dom
import { isNotFoundResult, loadContext, loadProps } from "@kamski-js/frontend/testing";
import { ImageContext } from "@kamski-js/frontend";
import { renderToString } from "preact-render-to-string";
import { imageManifest } from "../.kamski/images.ts";

function renderPage(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(
    <ImageContext.Provider value={imageManifest}>{node}</ImageContext.Provider>,
  );
}
import { describe, expect, it } from "vitest";
import { createCtx } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import Layout from "../routes/_layout.tsx";
import HomePage, { page as pageDeclaration10 } from "../routes/index.tsx";
const homeLoad = pageDeclaration10.load as NonNullable<typeof pageDeclaration10.load>;
import ProductsPage, { page as pageDeclaration11 } from "../routes/products/index.tsx";
const productsLoad = pageDeclaration11.load as NonNullable<typeof pageDeclaration11.load>;
import ProductPage, { page as pageDeclaration12 } from "../routes/products/[slug].tsx";
const getStaticPaths = pageDeclaration12.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const productLoad = pageDeclaration12.load as NonNullable<typeof pageDeclaration12.load>;
import CategoryPage, { page as pageDeclaration13 } from "../routes/categories/[slug].tsx";
const categoryPaths = pageDeclaration13.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const categoryLoad = pageDeclaration13.load as NonNullable<typeof pageDeclaration13.load>;
const categoryMeta = pageDeclaration13.meta as (...args: any[]) => any;
const categoryRender = pageDeclaration13.render as NonNullable<typeof pageDeclaration13.render>;
const categoryTitle = pageDeclaration13.title as (...args: any[]) => any;
import middleware from "../routes/_middleware.ts";

describe("home page", () => {
  it("loads featured products and renders them", () => {
    const ctx = createCtx();
    const props = loadProps(homeLoad(loadContext(ctx)));
    expect(props.total).toBe(24);
    expect(props.featured.map((product) => product.slug)).toEqual([
      "stoneware-mug",
      "oak-desk-lamp",
      "oak-side-table",
      "ceramic-vase",
    ]);
    const html = renderPage(<HomePage {...props} locale="en" params={{}} pathname="/" />);
    expect(html).toContain("Product Catalog");
    expect(html).toContain("Stoneware mug");
    expect(html).toContain("/images/catalog-hero.png");
    expect(html).toContain("/products/ceramic-vase");
    expect(html).toContain('href="/categories/kitchen"');
    expect(html).toContain('href="/categories/tableware"');
  });
});

describe("product pages", () => {
  it("expands one static path per product from the ctx", () => {
    const paths = getStaticPaths({ ctx: createCtx(), locale: "en" });
    expect(paths).toHaveLength(24);
    expect(paths[0]).toEqual({ params: { slug: "stoneware-mug" } });
  });

  it("renders an in-stock product detail page", () => {
    const ctx = createCtx();
    const props = loadProps(productLoad(loadContext(ctx, { params: { slug: "oak-desk-lamp" } })));
    const html = renderPage(<ProductPage {...props} locale="en" params={{}} pathname="/" />);
    expect(html).toContain("Oak desk lamp");
    expect(html).toContain("Lighting / Table lamps");
    expect(html).toContain('href="/categories/lighting"');
    expect(html).toContain('href="/categories/table-lamps"');
    expect(html).toContain("7 in stock");
    expect(html).toContain("/images/oak-desk-lamp.png");
  });

  it("renders the out-of-stock branch", () => {
    const ctx = createCtx();
    const props = loadProps(productLoad(loadContext(ctx, { params: { slug: "glass-carafe" } })));
    const html = renderPage(<ProductPage {...props} locale="en" params={{}} pathname="/" />);
    expect(html).toContain("Out of stock");
  });

  it("answers notFound for an unknown product", () => {
    const ctx = createCtx();
    const result = productLoad(loadContext(ctx, { params: { slug: "teapot" } }));
    expect(isNotFoundResult(result)).toBe(true);
  });

  it("renders the catalog page with the filter island", () => {
    const ctx = createCtx();
    const props = loadProps(productsLoad(loadContext(ctx)));
    expect(props.products).toHaveLength(24);
    const html = renderPage(<ProductsPage {...props} locale="en" params={{}} pathname="/" />);
    expect(html).toContain("Product catalog");
    expect(html).toContain("24 products shown");
    expect(html).toContain("Steel bookend");
    expect(html).toContain("Browse by category");
    expect(html).toContain('href="/categories/soft-furnishings"');
  });
});

describe("shell pages", () => {
  it("renders the custom 404 page and the layout", () => {
    expect(renderPage(<NotFoundPage />)).toContain("404 — not in the catalog");
    const html = renderPage(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain("/style.css");
    expect(html).toContain('href="/products"');
  });
});

describe("category pages", () => {
  it("enumerates every category and subcategory as a static path", () => {
    const ctx = createCtx();
    expect(categoryRender).toBe("static");
    const paths = categoryPaths({ ctx, locale: "en" });
    expect(paths).toHaveLength(15);
    expect(paths.map((path) => path.params.slug)).toContain("tableware");
  });

  it("renders a parent category with its children and products", () => {
    const ctx = createCtx();
    const props = loadProps(categoryLoad(loadContext(ctx, { params: { slug: "kitchen" } })));
    expect(props.parent).toBeNull();
    expect(props.children.map((child) => child.id)).toEqual(["cookware", "tableware"]);
    expect(props.products).toHaveLength(7);
    expect(categoryTitle(props)).toBe("Kitchen — Product Catalog");
    expect(categoryMeta(props).description).toContain("Cookware");
    const html = renderPage(<CategoryPage {...props} locale="en" params={{}} pathname="/" />);
    expect(html).toContain("<h1>Kitchen</h1>");
    expect(html).toContain('href="/categories/cookware"');
    expect(html).toContain("7 products in this category");
    expect(html).toContain("Enamel kettle");
  });

  it("renders a subcategory with a breadcrumb to its parent", () => {
    const ctx = createCtx();
    const props = loadProps(categoryLoad(loadContext(ctx, { params: { slug: "tables" } })));
    expect(props.parent?.id).toBe("furniture");
    expect(props.children).toEqual([]);
    expect(props.products).toHaveLength(1);
    const html = renderPage(<CategoryPage {...props} locale="en" params={{}} pathname="/" />);
    expect(html).toContain('href="/categories/furniture"');
    expect(html).toContain("1 product in this category");
    expect(html).toContain("Oak side table");
  });

  it("answers notFound for an unknown category", () => {
    const ctx = createCtx();
    expect(isNotFoundResult(categoryLoad(loadContext(ctx, { params: { slug: "outdoor" } })))).toBe(
      true,
    );
    expect(isNotFoundResult(categoryLoad(loadContext(ctx)))).toBe(true);
  });
});

describe("middleware", () => {
  it("redirects the legacy catalog path", async () => {
    const response = await middleware(new Request("http://localhost/catalog"), async () => {
      throw new Error("next must not be called");
    });
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/products");
  });

  it("stamps the catalog header on ordinary responses", async () => {
    const response = await middleware(
      new Request("http://localhost/products"),
      async () => new Response("ok"),
    );
    expect(response.headers.get("x-product-catalog")).toBe("dogfooding");
    expect(await response.text()).toBe("ok");
  });
});
