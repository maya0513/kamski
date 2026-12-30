import { describe, expect, it } from "vite-plus/test";
import { notFound, redirect, withCacheTags } from "./routing/load.ts";
import { defineCacheTag, defineJobs } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import {
  createJobsHarness,
  isNotFoundResult,
  isRedirectResult,
  loadContext,
  loadProps,
  mirrorCsrfCookie,
  resolveLoadOutcome,
} from "./testing.ts";

const bookTag = defineCacheTag("book:{slug}");
const duneTag = bookTag.for({ slug: "dune" });

describe("load result guards", () => {
  it("recognizes redirect and not-found results", () => {
    expect(isRedirectResult(redirect("/login"))).toBe(true);
    expect(isRedirectResult(notFound())).toBe(false);
    expect(isRedirectResult({})).toBe(false);
    expect(isRedirectResult(null)).toBe(false);
    expect(isRedirectResult("redirect")).toBe(false);
    expect(isNotFoundResult(notFound())).toBe(true);
    expect(isNotFoundResult(redirect("/login"))).toBe(false);
    expect(isNotFoundResult(null)).toBe(false);
  });

  it("loadProps returns the props object itself", () => {
    const props = { title: "Field notes" };
    expect(loadProps(props)).toBe(props);
  });

  it("loadProps accepts props declared with an interface", () => {
    interface PageProps {
      title: string;
    }
    const props: PageProps = { title: "Field notes" };
    expect(loadProps<PageProps>(props)).toBe(props);
  });

  it("loadProps unwraps a cache-tagged result", () => {
    expect(loadProps(withCacheTags({ title: "Dune" }, [duneTag]))).toEqual({
      title: "Dune",
    });
  });

  it("loadProps throws for a redirect result", () => {
    expect(() => loadProps(redirect("/login", 301))).toThrow(
      new TypeError(
        "load returned a redirect instead of props: assert the redirect result directly, or call loadProps on a props result",
      ),
    );
  });

  it("loadProps throws for a not-found result", () => {
    expect(() => loadProps(notFound())).toThrow(
      new TypeError("load returned notFound() instead of props"),
    );
  });

  it("resolveLoadOutcome classifies every result kind", () => {
    expect(resolveLoadOutcome("/specimens/[slug]", { slug: "rex" })).toEqual({
      cacheTags: [],
      kind: "props",
      props: { slug: "rex" },
    });
    expect(resolveLoadOutcome("/account", redirect("/login"))).toEqual({
      kind: "redirect",
      status: 302,
      url: "/login",
    });
    expect(resolveLoadOutcome("/specimens/[slug]", notFound())).toEqual({ kind: "notfound" });
  });
});

async function csrfResponse(): Promise<Response> {
  await Promise.resolve();
  const response = new Response("ok");
  response.headers.append("set-cookie", "kamski_csrf=abc; Path=/");
  return response;
}

describe("mirrorCsrfCookie without a document", () => {
  it("passes the response through untouched", async () => {
    const response = await mirrorCsrfCookie(csrfResponse)("http://localhost/api/me", {});
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });
});

describe("loadContext", () => {
  it("fills in empty params and a root request by default", () => {
    const ctx = { name: "app" },
      context = loadContext(ctx);
    expect(context.ctx).not.toBe(ctx);
    expect(context.ctx.name).toBe(ctx.name);
    expect(typeof context.ctx.afterBestEffort).toBe("function");
    expect(context.params).toEqual({});
    expect(context.request.url).toBe("http://localhost/");
    expect(context.request.method).toBe("GET");
    expect(context.pathname).toBe("/");
    expect(context.searchParams).toEqual({});
  });

  it("keeps the given params and request", () => {
    const request = new Request("http://localhost/products?sort=asc"),
      context = loadContext({ name: "app" }, { params: { slug: "lamp" }, request });
    expect(context.params).toEqual({ slug: "lamp" });
    expect(context.request).toBe(request);
    expect(context.pathname).toBe("/products");
    expect(context.searchParams).toEqual({});
  });

  it("keeps an explicitly given pathname and searchParams", () => {
    const searchParams = { q: "field" },
      context = loadContext({ name: "app" }, { pathname: "/search", searchParams });
    expect(context.pathname).toBe("/search");
    expect(context.searchParams).toBe(searchParams);
  });
});

describe("createJobsHarness", () => {
  it("fires a scheduled occurrence through the memory queue", async () => {
    const done: string[] = [],
      jobs = defineJobs({
        jobs: {
          tick: {
            handler: () => {
              done.push("ran");
            },
            payload: v.null(),
          },
        },
        schedules: [
          { cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" },
        ],
      }),
      harness = createJobsHarness({ ctx: {}, jobs });
    await harness.fireCron("0 * * * *", new Date("2026-12-15T11:00:00Z"));
    await harness.drain();
    expect(done).toEqual(["ran"]);
  });
});
