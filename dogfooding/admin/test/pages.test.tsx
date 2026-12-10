// @vitest-environment happy-dom
import { isRedirectResult, loadProps } from "@kamski-js/frontend/testing";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { createCtx, hooks } from "../kamski.server.ts";
import NotFoundPage from "../routes/_404.tsx";
import ErrorPage from "../routes/_500.tsx";
import Layout from "../routes/_layout.tsx";
import AccountPage, { load as accountLoad } from "../routes/account.tsx";
import AdminPage, { load as adminLoad } from "../routes/admin.tsx";
import ApiDocsPage from "../routes/api-docs.tsx";
import HomePage, { load as homeLoad } from "../routes/index.tsx";
import LoginPage from "../routes/login.tsx";
import RecordsPage, { load as recordsLoad } from "../routes/records.tsx";
import StatusPage, { load as statusLoad } from "../routes/status.tsx";
import { authedRequest, directSession, loadContext, makeApp } from "./helpers.ts";

describe("public pages", () => {
  it("loads console counts and renders the home page", () => {
    const ctx = createCtx();
    const props = loadProps(homeLoad(loadContext({ ctx })));
    expect(props.records).toBe(9);
    expect(props.activeRecords).toBe(5);
    expect(props.users).toBe(2);
    const html = renderToString(<HomePage {...props} />);
    expect(html).toContain("Admin Console");
    expect(html).toContain("Active records: 5");
  });

  it("renders every record on the records page", () => {
    const ctx = createCtx();
    const props = loadProps(recordsLoad(loadContext({ ctx })));
    expect(props.records).toHaveLength(9);
    const html = renderToString(<RecordsPage {...props} />);
    expect(html).toContain("Access review");
    expect(html).toContain("Release calendar");
  });

  it("renders the API guide, login page, error pages, and layout", () => {
    expect(renderToString(<ApiDocsPage />)).toContain("/openapi.json");
    expect(renderToString(<ApiDocsPage />)).toContain("/api/records?page=1");
    expect(renderToString(<LoginPage />)).toContain("Demo accounts");
    expect(renderToString(<LoginPage />)).toContain("admin@console.example");
    expect(renderToString(<NotFoundPage />)).toContain("404");
    expect(renderToString(<ErrorPage />)).toContain("500");
    const html = renderToString(
      <Layout params={{}} slots={{}}>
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
    const ctx = createCtx();
    const first = loadProps(statusLoad(loadContext({ ctx })));
    expect(first.views).toBe(1);
    expect(first.generatedAt).toBeGreaterThan(0);
    const second = loadProps(statusLoad(loadContext({ ctx })));
    expect(second.views).toBe(2);
    const html = renderToString(<StatusPage {...second} />);
    expect(html).toContain("Status views: 2");
    expect(html).toContain("console-status");
  });
});

describe("account page", () => {
  it("redirects anonymous visitors to the login page", async () => {
    const app = makeApp();
    const result = await accountLoad(
      loadContext({ ctx: app.ctx, request: new Request("http://localhost/account") }),
    );
    expect(isRedirectResult(result)).toBe(true);
    if (isRedirectResult(result)) {
      expect(result.url).toBe("/login");
    }
  });

  it("renders the signed-in account", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const result = loadProps(
      await accountLoad(
        loadContext({ ctx: app.ctx, request: authedRequest("/account", member.cookie) }),
      ),
    );
    expect(result.name).toBe("Jamie Park");
    expect(result.role).toBe("member");
    const html = renderToString(<AccountPage {...result} />);
    expect(html).toContain("Signed in as Jamie Park (member, u-member)");
  });
});

describe("admin page", () => {
  it("redirects anonymous visitors to login and members to home", async () => {
    const app = makeApp();
    const anonymous = await adminLoad(
      loadContext({ ctx: app.ctx, request: new Request("http://localhost/admin") }),
    );
    expect(isRedirectResult(anonymous)).toBe(true);
    if (isRedirectResult(anonymous)) {
      expect(anonymous.url).toBe("/login");
    }
    const member = await directSession(app, "member@console.example");
    const memberResult = await adminLoad(
      loadContext({ ctx: app.ctx, request: authedRequest("/admin", member.cookie) }),
    );
    expect(isRedirectResult(memberResult)).toBe(true);
    if (isRedirectResult(memberResult)) {
      expect(memberResult.url).toBe("/");
    }
  });

  it("renders the dashboard with hook statistics for admins", async () => {
    const app = makeApp();
    hooks.onRequest?.(new Request("http://localhost/api/health"), app.ctx);
    hooks.onResponse?.(
      new Response(null, { status: 200 }),
      new Request("http://localhost/api/health"),
      app.ctx,
    );
    const admin = await directSession(app, "admin@console.example");
    const result = loadProps(
      await adminLoad(
        loadContext({ ctx: app.ctx, request: authedRequest("/admin", admin.cookie) }),
      ),
    );
    expect(result.records).toBe(9);
    expect(result.activeRecords).toBe(5);
    expect(result.requests).toBe(1);
    expect(result.responses).toBe(1);
    const html = renderToString(<AdminPage {...result} />);
    expect(html).toContain("Admin dashboard");
    expect(html).toContain("Observation hooks");
    expect(html).toContain("Requests seen: 1");
    expect(html).toContain("GET /api/health -> 200");
  });
});
