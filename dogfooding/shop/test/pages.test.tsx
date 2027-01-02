// @vitest-environment happy-dom
import {
  isNotFoundResult,
  isRedirectResult,
  loadContext,
  loadProps,
} from "@kamski-js/frontend/testing";
import { ImageContext } from "@kamski-js/frontend";
import { renderToString } from "preact-render-to-string";
import { imageManifest } from "#kamski/images";

function renderPage(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(
    <ImageContext.Provider value={imageManifest}>{node}</ImageContext.Provider>,
  );
}
import { describe, expect, it } from "vitest";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import AccountPage, { page as pageDeclaration26 } from "../routes/account.tsx";
const accountLoad = pageDeclaration26.load as NonNullable<typeof pageDeclaration26.load>;
import AdminPage, { page as pageDeclaration27 } from "../routes/admin.tsx";
const adminLoad = pageDeclaration27.load as NonNullable<typeof pageDeclaration27.load>;
import CartPage from "../routes/cart.tsx";
import HomePage, { page as pageDeclaration28 } from "../routes/index.tsx";
const homeLoad = pageDeclaration28.load as NonNullable<typeof pageDeclaration28.load>;
import LoginPage, { page as loginDeclaration } from "../routes/login.tsx";
import ForgotPasswordPage from "../routes/forgot-password.tsx";
import ResetPasswordPage, { page as resetPasswordDeclaration } from "../routes/reset-password.tsx";
const resetPasswordLoad = resetPasswordDeclaration.load as NonNullable<
  typeof resetPasswordDeclaration.load
>;
const loginLoad = loginDeclaration.load as NonNullable<typeof loginDeclaration.load>;
import NoticePage, { page as pageDeclaration29 } from "../routes/notice.tsx";
const noticeCache = pageDeclaration29.cache as NonNullable<typeof pageDeclaration29.cache>;
const noticeLoad = pageDeclaration29.load as NonNullable<typeof pageDeclaration29.load>;
import ProductsPage, { page as pageDeclaration30 } from "../routes/products/index.tsx";
const productsLoad = pageDeclaration30.load as NonNullable<typeof pageDeclaration30.load>;
import ProductPage, { page as pageDeclaration31 } from "../routes/products/[slug].tsx";
const productLoad = pageDeclaration31.load as NonNullable<typeof pageDeclaration31.load>;
import { authedRequest, call, directSession, makeApp } from "./test-helpers.ts";

describe("home page", () => {
  it("loads featured products and renders them", async () => {
    const ctx = makeApp().ctx;
    const props = loadProps(await homeLoad(loadContext(ctx)));
    expect(props.featuredProducts.map((product) => product.slug)).toEqual([
      "canvas-tote",
      "enamel-mug",
      "notebook-set",
    ]);
    const html = renderPage(
      <HomePage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Corner Shop");
    expect(html).toContain("Canvas tote bag");
    expect(html).toContain("/images/corner-shop.png");
  });
});

describe("product pages", () => {
  it("renders the product index with stock states", async () => {
    const ctx = makeApp().ctx;
    const props = loadProps(
      await productsLoad(
        loadContext(ctx, { searchParams: { category: [], q: "", sort: "featured" } }),
      ),
    );
    const html = renderPage(
      <ProductsPage {...props} locale="en" params={{}} pathname="/products" searchParams={{ category: [], q: "", sort: "featured" }} />,
    );
    expect(html).toContain("Wooden stool");
    expect(html).toContain("Out of stock");
    expect(html).toContain("Add Canvas tote bag to cart");
  });

  it("renders a product page with live stock", async () => {
    const ctx = makeApp().ctx;
    const props = loadProps(
      await productLoad(loadContext(ctx, { params: { slug: "canvas-tote" } })),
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
    expect(html).toContain("14 available");
  });

  it("renders the out-of-stock branch and notFound for unknown products", async () => {
    const ctx = makeApp().ctx;
    const soldOut = loadProps(
      await productLoad(loadContext(ctx, { params: { slug: "wooden-stool" } })),
    );
    const html = renderPage(
      <ProductPage
        {...soldOut}
        locale="en"
        params={{ slug: "product" }}
        pathname="/"
        searchParams={{}}
      />,
    );
    expect(html).toContain("out of stock");
    expect(
      isNotFoundResult(await productLoad(loadContext(ctx, { params: { slug: "invisible-ink" } }))),
    ).toBe(true);
  });
});

describe("shell pages", () => {
  it("renders the cart and login pages", () => {
    expect(renderPage(<CartPage />)).toContain("Pricing your cart");
    const loginProps = loadProps(
      loginLoad(loadContext(makeApp().ctx, { searchParams: { next: "/account" } })),
    );
    expect(loginProps.next).toBe("/account");
    expect(
      loadProps(
        loginLoad(
          loadContext(makeApp().ctx, {
            searchParams: { next: "https://evil.example" },
          }),
        ),
      ).next,
    ).toBeUndefined();
    const loginHtml = renderPage(
      <LoginPage {...loginProps} locale="en" params={{}} pathname="/login" searchParams={{}} />,
    );
    expect(loginHtml).toContain("Demo accounts");
    expect(loginHtml).toContain("/forgot-password");
  });

  it("renders the password reset pages with and without a token", () => {
    expect(renderPage(<ForgotPasswordPage />)).toContain("Forgot your password?");
    const withToken = loadProps(
      resetPasswordLoad(loadContext(makeApp().ctx, { searchParams: { token: "abc123" } })),
    );
    expect(withToken.token).toBe("abc123");
    expect(
      renderPage(
        <ResetPasswordPage
          {...withToken}
          locale="en"
          params={{}}
          pathname="/reset-password"
          searchParams={{ token: "abc123" }}
        />,
      ),
    ).toContain("Choose a new password");
    const withoutToken = loadProps(
      resetPasswordLoad(loadContext(makeApp().ctx, { searchParams: { token: "" } })),
    );
    expect(withoutToken.token).toBe("");
    expect(
      renderPage(
        <ResetPasswordPage
          {...withoutToken}
          locale="en"
          params={{}}
          pathname="/reset-password"
          searchParams={{ token: "" }}
        />,
      ),
    ).toContain("Request a new link");
  });

  it("renders the custom error pages and the layout", () => {
    expect(renderPage(<NotFoundPage />)).toContain("404 — not on our shelves");
    expect(renderPage(<ErrorPage />)).toContain("500");
    const html = renderPage(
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
      expect(result.url).toBe("/login?next=%2Faccount");
    }
  });

  it("renders the signed-in account with an empty order history", async () => {
    const app = makeApp();
    const { cookie } = await directSession(app, "ren@corner-shop.example");
    const result = loadProps(
      await accountLoad(loadContext(app.ctx, { request: authedRequest("/account", cookie) })),
    );
    expect(result.name).toBe("Ren Ito");
    const html = renderPage(
      <AccountPage {...result} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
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
      idempotencyKey: "account-order-1",
    });
    await call(app, "POST", "/api/orders", {
      body: { address: "1 Corner Lane", items: [{ qty: 1, slug: "enamel-mug" }], name: "Mina" },
      cookie: mina.cookie,
      csrf: mina.csrf,
      idempotencyKey: "account-order-2",
    });
    const result = loadProps(
      await accountLoad(loadContext(app.ctx, { request: authedRequest("/account", mina.cookie) })),
    );
    const html = renderPage(
      <AccountPage {...result} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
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
    const html = renderPage(
      <AdminPage {...result} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Admin dashboard");
    expect(html).toContain("Page cache");
  });
});

describe("notice page", () => {
  it("counts visitors through its load and declares its cache tag", () => {
    expect(noticeCache).toEqual({
      tags: [expect.objectContaining({ template: "shop-notice" })],
      ttlSeconds: 300,
    });
    const ctx = makeApp().ctx;
    const first = loadProps(noticeLoad(loadContext(ctx)));
    expect(first.visitors).toBe(1);
    const second = loadProps(noticeLoad(loadContext(ctx)));
    expect(second.visitors).toBe(2);
    const html = renderPage(
      <NoticePage {...second} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Notice counter: 2");
  });
});
