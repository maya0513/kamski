// @vitest-environment happy-dom
import {
  isNotFoundResult,
  isRedirectResult,
  loadContext,
  loadProps,
} from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { createCtx } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import AccountPage, { load as accountLoad } from "../routes/account.tsx";
import AdminPage, { load as adminLoad } from "../routes/admin.tsx";
import CartPage from "../routes/cart.tsx";
import HomePage, { load as homeLoad } from "../routes/index.tsx";
import LoginPage from "../routes/login.tsx";
import NoticePage, { cache as noticeCache, load as noticeLoad } from "../routes/notice.tsx";
import ProductsPage, { load as productsLoad } from "../routes/products/index.tsx";
import ProductPage, { load as productLoad } from "../routes/products/[slug].tsx";
import { authedRequest, call, directSession, makeApp } from "./helpers.ts";

describe("home page", () => {
  it("loads featured products and renders them", async () => {
    const ctx = createCtx();
    const props = loadProps(await homeLoad(loadContext(ctx)));
    expect(props.featuredProducts.map((product) => product.slug)).toEqual([
      "canvas-tote",
      "enamel-mug",
      "notebook-set",
    ]);
    const html = renderToString(<HomePage {...props} />);
    expect(html).toContain("Corner Shop");
    expect(html).toContain("Canvas tote bag");
    expect(html).toContain("/images/corner-shop.png");
  });
});

describe("product pages", () => {
  it("renders the product index with stock states", async () => {
    const ctx = createCtx();
    const props = loadProps(await productsLoad(loadContext(ctx)));
    const html = renderToString(<ProductsPage {...props} />);
    expect(html).toContain("Wooden stool");
    expect(html).toContain("Out of stock");
    expect(html).toContain("Add Canvas tote bag to cart");
  });

  it("renders a product page with live stock", async () => {
    const ctx = createCtx();
    const props = loadProps(
      await productLoad(loadContext(ctx, { params: { slug: "canvas-tote" } })),
    );
    const html = renderToString(<ProductPage {...props} />);
    expect(html).toContain("14 available");
  });

  it("renders the out-of-stock branch and notFound for unknown products", async () => {
    const ctx = createCtx();
    const soldOut = loadProps(
      await productLoad(loadContext(ctx, { params: { slug: "wooden-stool" } })),
    );
    const html = renderToString(<ProductPage {...soldOut} />);
    expect(html).toContain("out of stock");
    expect(
      isNotFoundResult(await productLoad(loadContext(ctx, { params: { slug: "invisible-ink" } }))),
    ).toBe(true);
  });
});

describe("shell pages", () => {
  it("renders the cart and login pages", () => {
    expect(renderToString(<CartPage />)).toContain("Pricing your cart");
    expect(renderToString(<LoginPage />)).toContain("Demo accounts");
  });

  it("renders the custom error pages and the layout", () => {
    expect(renderToString(<NotFoundPage />)).toContain("404 — not on our shelves");
    expect(renderToString(<ErrorPage />)).toContain("500");
    const html = renderToString(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain("/style.css");
    expect(html).toContain("Cart (0)");
  });
});

describe("account page", () => {
  it("redirects anonymous visitors to the login page", async () => {
    const app = makeApp();
    const result = await accountLoad(
      loadContext(app.ctx, { request: new Request("http://localhost/account") }),
    );
    expect(isRedirectResult(result)).toBe(true);
    if (isRedirectResult(result)) {
      expect(result.url).toBe("/login");
    }
  });

  it("renders the signed-in account with an empty order history", async () => {
    const app = makeApp();
    const { cookie } = await directSession(app, "ren@corner-shop.example");
    const result = loadProps(
      await accountLoad(loadContext(app.ctx, { request: authedRequest("/account", cookie) })),
    );
    expect(result.name).toBe("Ren Ito");
    const html = renderToString(<AccountPage {...result} />);
    expect(html).toContain("No orders yet.");
  });

  it("renders placed orders", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    await call(app, "POST", "/api/orders", {
      body: {
        address: "1 Corner Lane",
        couponCode: "WELCOME10",
        items: [{ qty: 1, slug: "brass-lamp" }],
        name: "Mina",
      },
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    await call(app, "POST", "/api/orders", {
      body: { address: "1 Corner Lane", items: [{ qty: 1, slug: "enamel-mug" }], name: "Mina" },
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    const result = loadProps(
      await accountLoad(loadContext(app.ctx, { request: authedRequest("/account", mina.cookie) })),
    );
    const html = renderToString(<AccountPage {...result} />);
    expect(html).toContain("order-1");
    expect(html).toContain("Brass desk lamp × 1");
    expect(html).toContain("coupon WELCOME10 (-¥720)");
  });
});

describe("admin page", () => {
  it("redirects anonymous visitors and members", async () => {
    const app = makeApp();
    const anonymous = await adminLoad(
      loadContext(app.ctx, { request: new Request("http://localhost/admin") }),
    );
    expect(isRedirectResult(anonymous)).toBe(true);
    const ren = await directSession(app, "ren@corner-shop.example");
    const member = await adminLoad(
      loadContext(app.ctx, { request: authedRequest("/admin", ren.cookie) }),
    );
    expect(isRedirectResult(member)).toBe(true);
    if (isRedirectResult(member)) {
      expect(member.url).toBe("/");
    }
  });

  it("renders the dashboard for admins", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    const result = loadProps(
      await adminLoad(loadContext(app.ctx, { request: authedRequest("/admin", mina.cookie) })),
    );
    expect(result.products).toBe(6);
    const html = renderToString(<AdminPage {...result} />);
    expect(html).toContain("Admin dashboard");
    expect(html).toContain("Page cache");
  });
});

describe("notice page", () => {
  it("counts visitors through its load and declares its cache tag", () => {
    expect(noticeCache).toEqual({ tags: ["shop-notice"], ttlSeconds: 300 });
    const ctx = createCtx();
    const first = loadProps(noticeLoad(loadContext(ctx)));
    expect(first.visitors).toBe(1);
    const second = loadProps(noticeLoad(loadContext(ctx)));
    expect(second.visitors).toBe(2);
    const html = renderToString(<NoticePage {...second} />);
    expect(html).toContain("Notice counter: 2");
  });
});
