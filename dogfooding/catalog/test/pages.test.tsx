// @vitest-environment happy-dom
import { isNotFoundResult, loadContext, loadProps } from "@kamski-js/frontend/testing";
import { ImageContext } from "@kamski-js/frontend";
import { renderToString } from "preact-render-to-string";
import { imageManifest } from "#kamski/images";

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
import CategoryPage, { page as pageDeclaration13 } from "../routes/categories/[slug]/index.tsx";
const categoryPaths = pageDeclaration13.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const categoryLoad = pageDeclaration13.load as NonNullable<typeof pageDeclaration13.load>;
const categoryMeta = pageDeclaration13.meta as (...args: any[]) => any;
const categoryRender = pageDeclaration13.render as NonNullable<typeof pageDeclaration13.render>;
const categoryTitle = pageDeclaration13.title as (...args: any[]) => any;
import CategoryPagedPage, {
  page as pageDeclaration14,
} from "../routes/categories/[slug]/page/[page].tsx";
const categoryPagedPaths = pageDeclaration14.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string> }[];
const categoryPagedLoad = pageDeclaration14.load as NonNullable<typeof pageDeclaration14.load>;
const categoryPagedTitle = pageDeclaration14.title as (...args: any[]) => any;
const categoryPagedMeta = pageDeclaration14.meta as (...args: any[]) => any;
import { CategoryProducts } from "../components/CategoryProducts.tsx";
import BrowsePage, { page as browseDeclaration } from "../routes/browse/[...path].tsx";
const browsePathsOf = browseDeclaration.getStaticPaths as (
  ...args: any[]
) => { params: Record<string, string[]> }[];
const browseLoad = browseDeclaration.load as NonNullable<typeof browseDeclaration.load>;
const browseTitle = browseDeclaration.title as (...args: any[]) => any;
const browseMeta = browseDeclaration.meta as (...args: any[]) => any;
import middleware from "../routes/_middleware.ts";

describe("home page", () => {
  it("loads featured products and renders them", () => {
    const ctx = createCtx();
    const props = loadProps(homeLoad(loadContext(ctx)));
    expect(props.total).toBe(3864);
    expect(props.featured.map((product) => product.slug)).toEqual([
      "stoneware-mug",
      "oak-desk-lamp",
      "oak-side-table",
      "ceramic-vase",
    ]);
    const html = renderPage(
      <HomePage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Product Catalog");
    expect(html).toContain("3864 products");
    expect(html).toContain("Stoneware mug");
    expect(html).toContain("/images/catalog-hero.png");
    expect(html).toContain("/products/ceramic-vase");
    expect(html).toContain('href="/categories/kitchen"');
    expect(html).toContain('href="/categories/tableware"');
  });
});

describe("product pages", () => {
  it("expands one static path per product, variants included, from the ctx", () => {
    const paths = getStaticPaths({ ctx: createCtx(), locale: "en" });
    expect(paths).toHaveLength(3864);
    expect(paths[0]).toEqual({ params: { slug: "stoneware-mug" } });
    expect(paths.at(-1)).toEqual({
      params: { slug: "ceramic-planter-terracotta-striped-extra-large" },
    });
  });

  it("renders an in-stock product detail page", () => {
    const ctx = createCtx();
    const props = loadProps(productLoad(loadContext(ctx, { params: { slug: "oak-desk-lamp" } })));
    const html = renderPage(
      <ProductPage
        {...props}
        locale="en"
        params={{ slug: "product" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("Oak desk lamp");
    expect(html).toContain("Lighting / Table lamps");
    expect(html).toContain('href="/categories/lighting"');
    expect(html).toContain('href="/categories/table-lamps"');
    expect(html).toContain("7 in stock");
    expect(html).toContain("/images/oak-desk-lamp.png");
  });

  it("renders a generated variant detail page", () => {
    const ctx = createCtx();
    const props = loadProps(
      productLoad(loadContext(ctx, { params: { slug: "stoneware-mug-amber-plain-small" } })),
    );
    const html = renderPage(
      <ProductPage
        {...props}
        locale="en"
        params={{ slug: "product" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("Stoneware mug — Amber, plain, small");
    expect(html).toContain("38 in stock");
    expect(html).toContain("¥1800");
  });

  it("renders the out-of-stock branch", () => {
    const ctx = createCtx();
    const props = loadProps(productLoad(loadContext(ctx, { params: { slug: "glass-carafe" } })));
    const html = renderPage(
      <ProductPage
        {...props}
        locale="en"
        params={{ slug: "product" }}
        pathname="/"
        searchParams={{}}
      />,
    );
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
    expect(props.total).toBe(3864);
    expect(props.totalPages).toBe(161);
    const html = renderPage(
      <ProductsPage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Product catalog");
    expect(html).toContain("3864 products found, 24 shown");
    expect(html).toContain("Page 1 of 161");
    expect(html).toContain("Steel bookend");
    expect(html).not.toContain("Terracotta, striped, extra large");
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
    expect(props.products).toHaveLength(48);
    expect(props.total).toBe(1127);
    expect(props.page).toBe(1);
    expect(props.totalPages).toBe(24);
    expect(categoryTitle(props)).toBe("Kitchen — Product Catalog");
    expect(categoryMeta(props).description).toContain("Cookware");
    const html = renderPage(
      <CategoryPage
        {...props}
        locale="en"
        params={{ slug: "kitchen" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("<h1>Kitchen</h1>");
    expect(html).toContain('href="/categories/cookware"');
    expect(html).toContain("1127 products in this category");
    expect(html).toContain("Page 1 of 24");
    expect(html).toContain('href="/categories/kitchen/page/2"');
    expect(html).not.toContain("Previous page");
    expect(html).toContain("Enamel kettle");
  });

  it("renders a subcategory with a breadcrumb to its parent", () => {
    const ctx = createCtx();
    const props = loadProps(categoryLoad(loadContext(ctx, { params: { slug: "tables" } })));
    expect(props.parent?.id).toBe("furniture");
    expect(props.children).toEqual([]);
    expect(props.products).toHaveLength(48);
    expect(props.total).toBe(161);
    expect(props.totalPages).toBe(4);
    const html = renderPage(
      <CategoryPage
        {...props}
        locale="en"
        params={{ slug: "kitchen" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain('href="/categories/furniture"');
    expect(html).toContain("161 products in this category");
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

describe("category pagination pages", () => {
  it("enumerates every category page beyond the first as a static path", () => {
    const paths = categoryPagedPaths({ ctx: createCtx(), locale: "en" });
    expect(paths).toHaveLength(154);
    expect(paths).toContainEqual({ params: { page: "24", slug: "kitchen" } });
    expect(paths).toContainEqual({ params: { page: "4", slug: "tables" } });
    expect(paths.map((path) => path.params.page)).not.toContain("1");
  });

  it("renders a middle category page with previous and next links", () => {
    const ctx = createCtx();
    const props = loadProps(
      categoryPagedLoad(loadContext(ctx, { params: { page: 2, slug: "kitchen" } })),
    );
    expect(props.page).toBe(2);
    expect(props.total).toBe(1127);
    expect(props.totalPages).toBe(24);
    expect(props.products).toHaveLength(48);
    expect(props.products[0]?.slug).toBe("stoneware-mug-cream-speckled-medium");
    expect(categoryPagedTitle(props)).toBe("Kitchen page 2 — Product Catalog");
    expect(categoryPagedMeta(props).description).toContain("Cookware");
    const html = renderPage(
      <CategoryPagedPage
        {...props}
        locale="en"
        params={{ page: 2, slug: "kitchen" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("Page 2 of 24");
    expect(html).toContain('href="/categories/kitchen"');
    expect(html).toContain('href="/categories/kitchen/page/3"');
  });

  it("renders the last category page without a next link", () => {
    const ctx = createCtx();
    const props = loadProps(
      categoryPagedLoad(loadContext(ctx, { params: { page: 24, slug: "kitchen" } })),
    );
    expect(props.products).toHaveLength(23);
    const html = renderPage(
      <CategoryPagedPage
        {...props}
        locale="en"
        params={{ page: 2, slug: "kitchen" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("Page 24 of 24");
    expect(html).toContain('href="/categories/kitchen/page/23"');
    expect(html).not.toContain("Next page");
  });

  it("answers notFound for overflow and unknown categories", () => {
    const ctx = createCtx();
    const load = (params: { page: number; slug: string }) =>
      categoryPagedLoad(loadContext(ctx, { params }));
    expect(isNotFoundResult(load({ page: 25, slug: "kitchen" }))).toBe(true);
    expect(isNotFoundResult(load({ page: 2, slug: "outdoor" }))).toBe(true);
  });

  it("renders a single-product category without pagination links", () => {
    const ctx = createCtx();
    const props = loadProps(categoryLoad(loadContext(ctx, { params: { slug: "tables" } })));
    const html = renderPage(
      <CategoryProducts
        children={[]}
        entry={props.entry}
        page={1}
        parent={null}
        products={props.products.slice(0, 1)}
        total={1}
        totalPages={1}
      />,
    );
    expect(html).toContain("1 product in this category");
    expect(html).toContain("Page 1 of 1");
    expect(html).not.toContain("Previous page");
    expect(html).not.toContain("Next page");
  });
});

describe("browse rest route", () => {
  it("enumerates the root, every category, and every subcategory as rest paths", () => {
    const paths = browsePathsOf({ ctx: createCtx(), locale: "en" });
    expect(paths).toHaveLength(16);
    expect(paths[0]).toEqual({ params: { path: [] } });
    expect(paths.map((path) => path.params.path)).toContainEqual(["kitchen"]);
    expect(paths.map((path) => path.params.path)).toContainEqual(["kitchen", "cookware"]);
  });

  it("renders the hierarchy root from the empty rest segment", () => {
    const ctx = createCtx();
    const props = loadProps(browseLoad(loadContext(ctx, { params: { path: [] } })));
    expect(props.trail).toEqual([]);
    expect(props.nodes.map((node) => node.entry.id)).toEqual([
      "kitchen",
      "lighting",
      "furniture",
      "textiles",
      "decor",
    ]);
    expect(props.total).toBe(3864);
    expect(browseTitle(props)).toBe("Browse — Product Catalog");
    expect(browseMeta(props).description).toContain("Browse the catalog");
    const html = renderPage(
      <BrowsePage
        {...props}
        locale="en"
        params={{ path: [] }}
        pathname="/browse"
        searchParams={{}}
      />,
    );
    expect(html).toContain("<h1>Browse the catalog</h1>");
    expect(html).toContain('href="/browse/kitchen"');
    expect(html).toContain("3864 products in this part of the catalog");
    const single = renderPage(
      <BrowsePage
        {...props}
        locale="en"
        nodes={[]}
        params={{ path: [] }}
        pathname="/browse"
        products={[]}
        searchParams={{}}
        total={1}
      />,
    );
    expect(single).toContain("1 product in this part of the catalog");
  });

  it("renders a category level with subcategory links", () => {
    const ctx = createCtx();
    const props = loadProps(browseLoad(loadContext(ctx, { params: { path: ["kitchen"] } })));
    expect(props.nodes.map((node) => node.href)).toEqual([
      "/browse/kitchen/cookware",
      "/browse/kitchen/tableware",
    ]);
    expect(props.total).toBe(1127);
    expect(browseTitle(props)).toBe("Kitchen — Product Catalog");
    const html = renderPage(
      <BrowsePage
        {...props}
        locale="en"
        params={{ path: ["kitchen"] }}
        pathname="/browse/kitchen"
        searchParams={{}}
      />,
    );
    expect(html).toContain('href="/browse/kitchen/cookware"');
    expect(html).toContain('href="/categories/kitchen"');
    expect(html).toContain("Enamel kettle");
  });

  it("renders a subcategory leaf with a breadcrumb to its parent", () => {
    const ctx = createCtx();
    const props = loadProps(
      browseLoad(loadContext(ctx, { params: { path: ["kitchen", "cookware"] } })),
    );
    expect(props.trail.map((entry) => entry.id)).toEqual(["kitchen", "cookware"]);
    expect(props.nodes).toEqual([]);
    expect(browseTitle(props)).toBe("Kitchen / Cookware — Product Catalog");
    expect(browseMeta(props).description).toContain("Pots");
    const html = renderPage(
      <BrowsePage
        {...props}
        locale="en"
        params={{ path: ["kitchen", "cookware"] }}
        pathname="/browse/kitchen/cookware"
        searchParams={{}}
      />,
    );
    expect(html).toContain('href="/browse/kitchen"');
    expect(html).toContain('href="/categories/cookware"');
  });

  it("answers notFound outside the hierarchy", () => {
    const ctx = createCtx();
    for (const path of [
      ["outdoor"],
      ["cookware"],
      ["kitchen", "tables"],
      ["kitchen", "cookware", "deeper"],
    ]) {
      expect(isNotFoundResult(browseLoad(loadContext(ctx, { params: { path } })))).toBe(true);
    }
    expect(isNotFoundResult(browseLoad(loadContext(ctx, { params: { path: [] } })))).toBe(false);
  });
});
