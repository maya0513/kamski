// @vitest-environment happy-dom
import { isRedirectResult, loadContext, loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { requestSnapshot } from "@kamski-js/backend";
import { describe, expect, it } from "vitest";
import serverDeclaration4 from "../kamski.server.ts";
const hooks = serverDeclaration4.hooks as NonNullable<typeof serverDeclaration4.hooks>;
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import AccountPage, { page as pageDeclaration5 } from "../routes/account.tsx";
const accountLoad = pageDeclaration5.load as NonNullable<typeof pageDeclaration5.load>;
import AdminPage, { page as pageDeclaration6 } from "../routes/admin.tsx";
const adminLoad = pageDeclaration6.load as NonNullable<typeof pageDeclaration6.load>;
import ApiDocsPage from "../routes/api-docs.tsx";
import HomePage, { page as pageDeclaration7 } from "../routes/index.tsx";
const homeLoad = pageDeclaration7.load as NonNullable<typeof pageDeclaration7.load>;
import LoginPage, { page as loginDeclaration } from "../routes/login.tsx";
const loginLoad = loginDeclaration.load as NonNullable<typeof loginDeclaration.load>;
import RecordsPage, { page as pageDeclaration8 } from "../routes/records.tsx";
const recordsLoad = pageDeclaration8.load as NonNullable<typeof pageDeclaration8.load>;
import StatusPage, { page as pageDeclaration9 } from "../routes/status.tsx";
const statusLoad = pageDeclaration9.load as NonNullable<typeof pageDeclaration9.load>;
import { authedRequest, directSession, makeApp } from "./test-helpers.ts";

describe("public pages", () => {
  it("loads console counts and renders the home page", () => {
    const ctx = makeApp().ctx;
    const props = loadProps(homeLoad(loadContext(ctx)));
    expect(props.records).toBe(240);
    expect(props.activeRecords).toBe(82);
    expect(props.users).toBe(3);
    const html = renderToString(
      <HomePage {...props} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Admin Console");
    expect(html).toContain("Active records: 82");
  });

  it("renders the first records page with pagination links", () => {
    const ctx = makeApp().ctx;
    const props = loadProps(
      recordsLoad(loadContext(ctx, { searchParams: { page: 1, status: "" } })),
    );
    expect(props.records).toHaveLength(20);
    expect(props.total).toBe(240);
    expect(props.totalPages).toBe(12);
    const html = renderToString(
      <RecordsPage
        {...props}
        locale="en"
        params={{}}
        pathname="/"
        searchParams={{ page: 1, status: "" }}
      />,
    );
    expect(html).toContain("Access review");
    expect(html).toContain("Next page");
    expect(html).not.toContain("Previous page");
  });

  it("renders a filtered later records page and clamps out-of-range pages", () => {
    const ctx = makeApp().ctx;
    const filtered = loadProps(
      recordsLoad(loadContext(ctx, { searchParams: { page: 5, status: "active" } })),
    );
    expect(filtered.total).toBe(82);
    expect(filtered.page).toBe(5);
    expect(filtered.records).toHaveLength(2);
    const html = renderToString(
      <RecordsPage
        {...filtered}
        locale="en"
        params={{}}
        pathname="/"
        searchParams={{ page: 5, status: "active" }}
      />,
    );
    expect(html).toContain("Previous page");
    expect(html).not.toContain("Next page");
    const clamped = loadProps(
      recordsLoad(loadContext(ctx, { searchParams: { page: 999, status: "" } })),
    );
    expect(clamped.page).toBe(12);
    const empty = loadProps(
      recordsLoad(loadContext(ctx, { searchParams: { page: 5, status: "unknown" } })),
    );
    expect(empty.records).toEqual([]);
    expect(empty.page).toBe(1);
    expect(empty.total).toBe(0);
    expect(empty.totalPages).toBe(1);
  });

  it("renders the API guide, login page, error pages, and layout", () => {
    expect(renderToString(<ApiDocsPage />)).toContain("/openapi.json");
    expect(renderToString(<ApiDocsPage />)).toContain("/api/records?page=1");
    const loginProps = loadProps(
      loginLoad(loadContext(makeApp().ctx, { searchParams: { next: "/admin" } })),
    );
    expect(loginProps.next).toBe("/admin");
    expect(loadProps(loginLoad(loadContext(makeApp().ctx))).next).toBeUndefined();
    const loginHtml = renderToString(
      <LoginPage
        {...loginProps}
        locale="en"
        params={{}}
        pathname="/login"
        searchParams={{ next: "/admin" }}
      />,
    );
    expect(loginHtml).toContain("Demo accounts");
    expect(loginHtml).toContain("admin@console.example");
    expect(loginProps.oauth).toBe("mock");
    expect(loginHtml).toContain("Sign in with OAuth (mock provider)");
    expect(loginHtml).toContain('href="/api/auth/oauth?returnTo=%2Fadmin"');
    const plainLoginHtml = renderToString(
      <LoginPage
        locale="en"
        next={undefined}
        oauth="provider"
        params={{}}
        pathname="/login"
        searchParams={{}}
      />,
    );
    expect(plainLoginHtml).toContain('href="/api/auth/oauth"');
    expect(plainLoginHtml).toContain(">Sign in with OAuth</a>");
    const unavailableLoginHtml = renderToString(
      <LoginPage
        locale="en"
        next={undefined}
        oauth="unavailable"
        params={{}}
        pathname="/login"
        searchParams={{}}
      />,
    );
    expect(unavailableLoginHtml).not.toContain("/api/auth/oauth");
    expect(renderToString(<NotFoundPage />)).toContain("404");
    expect(renderToString(<ErrorPage />)).toContain("500");
    const html = renderToString(
      <Layout locale="en" params={{}} pathname="/" slots={{}}>
        <p>page body</p>
      </Layout>,
    );
    expect(html).toContain("page body");
    expect(html).toContain("/style.css");
    expect(html).toContain("Admin Console");
  });
});

describe("status page", () => {
  it("counts views through its load and renders the cache tag", () => {
    const ctx = makeApp().ctx;
    const first = loadProps(statusLoad(loadContext(ctx)));
    expect(first.views).toBe(1);
    expect(first.generatedAt).toBeGreaterThan(0);
    const second = loadProps(statusLoad(loadContext(ctx)));
    expect(second.views).toBe(2);
    const html = renderToString(
      <StatusPage {...second} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Status views: 2");
    expect(html).toContain("console-status");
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

  it("renders the signed-in account", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const result = loadProps(
      await accountLoad(
        loadContext(app.ctx, { request: authedRequest("/account", member.cookie) }),
      ),
    );
    expect(result.name).toBe("Jamie Park");
    expect(result.role).toBe("member");
    const html = renderToString(
      <AccountPage {...result} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Signed in as Jamie Park (member, u-member)");
  });
});

describe("admin page", () => {
  it("redirects anonymous visitors to login and members to home", async () => {
    const app = makeApp();
    const anonymous = await adminLoad(
      loadContext(app.ctx, { request: new Request("http://localhost/admin") }),
    );
    expect(isRedirectResult(anonymous)).toBe(true);
    if (isRedirectResult(anonymous)) {
      expect(anonymous.url).toBe("/login?next=%2Fadmin");
    }
    const member = await directSession(app, "member@console.example");
    const memberResult = await adminLoad(
      loadContext(app.ctx, { request: authedRequest("/admin", member.cookie) }),
    );
    expect(isRedirectResult(memberResult)).toBe(true);
    if (isRedirectResult(memberResult)) {
      expect(memberResult.url).toBe("/");
    }
  });

  it("renders the dashboard with hook statistics for admins", async () => {
    const app = makeApp();
    const snapshot = requestSnapshot(new Request("http://localhost/api/health"));
    hooks.onRequest?.(snapshot, app.ctx);
    hooks.onResponse?.({ durationMs: 1, headers: new Headers(), status: 200 }, snapshot, app.ctx);
    const admin = await directSession(app, "admin@console.example");
    const result = loadProps(
      await adminLoad(loadContext(app.ctx, { request: authedRequest("/admin", admin.cookie) })),
    );
    expect(result.records).toBe(240);
    expect(result.activeRecords).toBe(82);
    expect(result.requests).toBe(1);
    expect(result.responses).toBe(1);
    const html = renderToString(
      <AdminPage {...result} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("Admin dashboard");
    expect(html).toContain("Observation hooks");
    expect(html).toContain("Requests seen: 1");
    expect(html).toContain("GET /api/health -> 200");
    expect(html).toContain("No audit entries yet.");
    expect(html).toContain("viewer@console.example — viewer");
  });
});

describe("admin page audit log", () => {
  it("renders recent audit entries when present", async () => {
    const app = makeApp();
    app.ctx.auditLog.push({
      action: "login.success",
      actorId: "u-admin",
      actorRole: "admin",
      at: "2026-12-13T00:00:00.000Z",
      detail: "admin@console.example",
      id: "audit-1",
      target: "u-admin",
    });
    const admin = await directSession(app, "admin@console.example");
    const result = loadProps(
      await adminLoad(loadContext(app.ctx, { request: authedRequest("/admin", admin.cookie) })),
    );
    const html = renderToString(
      <AdminPage {...result} locale="en" params={{}} pathname="/" searchParams={{}} />,
    );
    expect(html).toContain("login.success");
    expect(html).toContain("/api/admin/audit/export");
  });
});
