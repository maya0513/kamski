// @vitest-environment happy-dom
import { isNotFoundResult, isRedirectResult, loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { createCtx, hooks } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import middleware from "../routes/_middleware.ts";
import { nonceFor } from "../lib/csp.ts";
import AccountPage, { load as accountLoad } from "../routes/account.tsx";
import AdminPage, { load as adminLoad } from "../routes/admin.tsx";
import AppraisalPage from "../routes/appraisal.tsx";
import CartPage from "../routes/cart.tsx";
import HomePage, { load as homeLoad } from "../routes/index.tsx";
import LivePage, { CrewSection, WeatherSection, load as liveLoad } from "../routes/live.tsx";
import LoginPage from "../routes/login.tsx";
import NotesIndexPage, { load as notesLoad } from "../routes/notes/index.tsx";
import ResearchPage from "../routes/research.tsx";
import ShopIndexPage, { load as shopLoad } from "../routes/shop/index.tsx";
import ProductPage, { load as productLoad } from "../routes/shop/[slug].tsx";
import SpecimensIndexPage, { load as specimensLoad } from "../routes/specimens/index.tsx";
import SpecimenPage, { getStaticPaths, load as specimenLoad } from "../routes/specimens/[slug].tsx";
import StatusPage, { load as statusLoad } from "../routes/status.tsx";
import { authedRequest, call, directSession, loadContext, makeApp } from "./helpers.ts";

describe("home page", () => {
  it("loads featured content and renders it", () => {
    const ctx = createCtx();
    const props = loadProps(homeLoad(loadContext({ ctx })));
    expect(props.featuredSpecimens).toHaveLength(3);
    expect(props.featuredProducts.map((product) => product.slug)).not.toContain("skeleton-model");
    const html = renderToString(<HomePage {...props} />);
    expect(html).toContain("Saurus Institute");
    expect(html).toContain("Tyrannosaurus");
    expect(html).toContain("/images/hero.png");
  });
});

describe("notes pages", () => {
  it("renders the article index", () => {
    const ctx = createCtx();
    const props = loadProps(notesLoad(loadContext({ ctx })));
    const html = renderToString(<NotesIndexPage {...props} />);
    expect(html).toContain("How to read a bonebed");
    expect(html).toContain("/notes.xml");
  });
});

describe("specimen pages", () => {
  it("expands one static path per specimen", () => {
    const paths = getStaticPaths({ ctx: createCtx() });
    expect(paths).toHaveLength(9);
    expect(paths[0]).toEqual({ params: { slug: "tyrannosaurus" } });
  });

  it("renders a specimen detail page", () => {
    const ctx = createCtx();
    const props = loadProps(specimenLoad(loadContext({ ctx, params: { slug: "triceratops" } })));
    const html = renderToString(<SpecimenPage {...props} />);
    expect(html).toContain("Triceratops horridus");
    expect(html).toContain("Lance Formation, Wyoming");
  });

  it("answers notFound for an unknown specimen", () => {
    const ctx = createCtx();
    const result = specimenLoad(loadContext({ ctx, params: { slug: "mosasaurus" } }));
    expect(isNotFoundResult(result)).toBe(true);
  });

  it("renders the catalog page with the filter island", () => {
    const ctx = createCtx();
    const props = loadProps(specimensLoad(loadContext({ ctx })));
    const html = renderToString(<SpecimensIndexPage {...props} />);
    expect(html).toContain("Specimen catalog");
    expect(html).toContain("Coelophysis");
  });
});

describe("shop pages", () => {
  it("renders the shop index with stock states", () => {
    const ctx = createCtx();
    const props = loadProps(shopLoad(loadContext({ ctx })));
    const html = renderToString(<ShopIndexPage {...props} />);
    expect(html).toContain("Triceratops skeleton model");
    expect(html).toContain("Out of stock");
    expect(html).toContain("Add T. rex plush (40 cm) to cart");
  });

  it("renders a product page with live stock", () => {
    const ctx = createCtx();
    const props = loadProps(productLoad(loadContext({ ctx, params: { slug: "plush-trex" } })));
    const html = renderToString(<ProductPage {...props} />);
    expect(html).toContain("14 available");
  });

  it("renders the out-of-stock branch and notFound for unknown products", () => {
    const ctx = createCtx();
    const soldOut = loadProps(
      productLoad(loadContext({ ctx, params: { slug: "skeleton-model" } })),
    );
    const html = renderToString(<ProductPage {...soldOut} />);
    expect(html).toContain("out of stock");
    expect(
      isNotFoundResult(productLoad(loadContext({ ctx, params: { slug: "real-dinosaur" } }))),
    ).toBe(true);
  });
});

describe("shell pages", () => {
  it("renders the cart, login, appraisal, and research pages", () => {
    expect(renderToString(<CartPage />)).toContain("Pricing your cart");
    expect(renderToString(<LoginPage />)).toContain("Demo accounts");
    expect(renderToString(<AppraisalPage />)).toContain("Fossil appraisal");
    expect(renderToString(<ResearchPage />)).toContain("/openapi.json");
  });

  it("renders the custom error pages and the layout", () => {
    expect(renderToString(<NotFoundPage />)).toContain("404 — extinct");
    expect(renderToString(<ErrorPage />)).toContain("500");
    const html = renderToString(
      <Layout params={{}} slots={{}}>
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
      loadContext({
        ctx: app.ctx,
        request: new Request("http://localhost/account"),
      }),
    );
    expect(isRedirectResult(result)).toBe(true);
    if (isRedirectResult(result)) {
      expect(result.url).toBe("/login");
    }
  });

  it("renders the signed-in account with an empty order history", async () => {
    const app = makeApp();
    const { cookie } = await directSession(app, "kenji@saurus.example");
    const result = loadProps(
      await accountLoad(
        loadContext({
          ctx: app.ctx,
          request: authedRequest("/account", cookie),
        }),
      ),
    );
    expect(result.name).toBe("Kenji Mori");
    const html = renderToString(<AccountPage {...result} />);
    expect(html).toContain("No orders yet.");
  });

  it("renders placed orders", async () => {
    const app = makeApp();
    const ada = await directSession(app, "ada@saurus.example");
    await call(app, "POST", "/api/orders", {
      body: { address: "1 Fossil Way", items: [{ qty: 1, slug: "amber-pendant" }], name: "Ada" },
      cookie: ada.cookie,
      csrf: ada.csrf,
    });
    const result = loadProps(
      await accountLoad(
        loadContext({
          ctx: app.ctx,
          request: authedRequest("/account", ada.cookie),
        }),
      ),
    );
    const html = renderToString(<AccountPage {...result} />);
    expect(html).toContain("order-1");
    expect(html).toContain("Amber pendant × 1");
  });
});

describe("admin page", () => {
  it("redirects anonymous visitors and members", async () => {
    const app = makeApp();
    const anonymous = await adminLoad(
      loadContext({
        ctx: app.ctx,
        request: new Request("http://localhost/admin"),
      }),
    );
    expect(isRedirectResult(anonymous)).toBe(true);
    const kenji = await directSession(app, "kenji@saurus.example");
    const member = await adminLoad(
      loadContext({
        ctx: app.ctx,
        request: authedRequest("/admin", kenji.cookie),
      }),
    );
    expect(isRedirectResult(member)).toBe(true);
    if (isRedirectResult(member)) {
      expect(member.url).toBe("/");
    }
  });

  it("renders the dashboard for admins", async () => {
    const app = makeApp();
    hooks.onResponse?.(
      new Response(null, { status: 200 }),
      new Request("http://localhost/api/health"),
      app.ctx,
    );
    const ada = await directSession(app, "ada@saurus.example");
    const result = loadProps(
      await adminLoad(
        loadContext({
          ctx: app.ctx,
          request: authedRequest("/admin", ada.cookie),
        }),
      ),
    );
    expect(result.specimens).toBe(9);
    const html = renderToString(<AdminPage {...result} />);
    expect(html).toContain("Admin dashboard");
    expect(html).toContain("Observation hooks");
    expect(html).toContain("GET /api/health -> 200");
  });
});

describe("status page", () => {
  it("counts visitors through its load", () => {
    const ctx = createCtx();
    const first = loadProps(statusLoad(loadContext({ ctx })));
    expect(first.visitors).toBe(1);
    const second = loadProps(statusLoad(loadContext({ ctx })));
    expect(second.visitors).toBe(2);
    const html = renderToString(<StatusPage {...second} />);
    expect(html).toContain("Visitor counter: 2");
  });
});

describe("live page", () => {
  it("renders the shell and resolves both streamed sections", async () => {
    const ctx = createCtx();
    const props = loadProps(liveLoad(loadContext({ ctx })));
    expect(props.specimenCount).toBe(9);
    const html = renderToString(<LivePage {...props} />);
    expect(html).toContain("Live from Sector 7");
    const crew = renderToString(await CrewSection());
    expect(crew).toContain("Crew on site");
    const weather = renderToString(await WeatherSection());
    expect(weather).toContain("Quarry weather");
  });
});

describe("middleware", () => {
  it("redirects /home to /", async () => {
    const response = await middleware(new Request("http://localhost/home"), async () => {
      throw new Error("next must not be called");
    });
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/");
  });

  it("stamps institute header on other responses", async () => {
    const response = await middleware(
      new Request("http://localhost/specimens"),
      async () => new Response("ok"),
    );
    expect(response.headers.get("x-saurus-institute")).toBe("dogfooding");
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(await response.text()).toBe("ok");
  });

  it("serves HTML responses under a script CSP keyed to the request nonce", async () => {
    const request = new Request("http://localhost/live");
    const response = await middleware(
      request,
      async () =>
        new Response("<html></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );
    expect(response.headers.get("content-security-policy")).toBe(
      `script-src 'self' 'nonce-${nonceFor(request)}'`,
    );
  });
});
