import { describe, expect, it } from "vite-plus/test";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";
import { createRouter } from "../src/routing/router.ts";
import {
  createRuntimeHandler,
  type RuntimeApp,
  type RuntimeEntry,
} from "../src/routing/runtime.ts";
import type { Middleware } from "../src/routing/middleware.ts";
import { fakeEntry as fakeEntryBase, rendered, noStatic } from "./runtime-helpers.ts";

const config: KamskiConfig = resolveConfig({ title: "runtime test" });

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return fakeEntryBase({
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      return pathname === "/api/echo" && request.method === "POST"
        ? new Response("posted", { headers: { "x-api": "runtime" }, status: 201 })
        : null;
    },
    renderRuntimeRoute: async (pattern) => {
      await Promise.resolve();
      if (pattern === "/live") {
        return rendered("live title", "live-body", { description: "live desc" });
      }
      if (pattern === "/plain") {
        return rendered("plain title", "plain-body");
      }
      if (pattern === "/gone") {
        return { redirect: { status: 302, url: "/live" } };
      }
      if (pattern === "/missing") {
        return { notfound: true };
      }
      return { skipped: true };
    },
    ...overrides,
  });
}

function fakeApp(entry: RuntimeEntry, hasNotfound = true): RuntimeApp {
  return {
    config,
    entry,
    hasError: false,
    hasNotfound,
    pages: createRouter([
      { pattern: "/live", value: "/live" },
      { pattern: "/plain", value: "/plain" },
      { pattern: "/static", value: "/static" },
      { pattern: "/gone", value: "/gone" },
      { pattern: "/missing", value: "/missing" },
    ]),
  };
}

const denyMiddleware: Middleware = async () => {
  await Promise.resolve();
  return new Response("denied", { status: 403 });
};

const headerMiddleware: Middleware = async (_request, next) => {
  const response = await next();
  response.headers.set("x-mw", "yes");
  return response;
};

const repeatedNextMiddleware: Middleware = async (_request, next) => {
  const first = await next();
  const second = await next();
  expect(second).toBe(first);
  first.headers.set("x-mw", "yes");
  return first;
};

describe("createRuntimeHandler", () => {
  it("serves static responses before any dynamic handling for GET", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), async (pathname) => {
      await Promise.resolve();
      return pathname === "/static"
        ? new Response("static-body", { headers: { "content-type": "text/plain" } })
        : null;
    });
    const res = await handler(new Request("http://localhost/static"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("static-body");
  });

  it("does not serve static responses for POST", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), async () => {
      await Promise.resolve();
      return new Response("static-body");
    });
    const res = await handler(new Request("http://localhost/api/echo", { method: "POST" }));
    expect(res.status).toBe(201);
    expect(await res.text()).toBe("posted");
  });

  it("renders ssr pages with their meta", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("live-body");
    expect(html).toContain("<title>live title</title>");
    expect(html).toContain('<meta name="description" content="live desc">');
  });

  it("renders pages without meta and normalizes a trailing slash", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/plain/"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("plain-body");
    expect(html).not.toContain("og:title");
  });

  it("falls back to the 404 page for ssg pages and unknown paths", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const skipped = await handler(new Request("http://localhost/static"));
    expect(skipped.status).toBe(404);
    expect(await skipped.text()).toContain("nf-body");
    const unknown = await handler(new Request("http://localhost/nope"));
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain("nf-body");
  });

  it("answers a plain 404 when there is no 404 page", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry(), false), noStatic);
    const res = await handler(new Request("http://localhost/nope"));
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe("not found");
  });

  it("answers a plain 404 when the 404 page itself does not render", async () => {
    const entry = fakeEntry({
      renderRoute: async () => {
        await Promise.resolve();
        return { skipped: true };
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry), noStatic);
    const res = await handler(new Request("http://localhost/nope"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });

  it("returns a redirect response when load redirects", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/gone"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/live");
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("answers with the 404 page when load reports notFound", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/missing"));
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("nf-body");
  });
});

describe("createRuntimeHandler middleware", () => {
  it("lets middleware short-circuit dynamic handling", async () => {
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: denyMiddleware })),
      noStatic,
    );
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("denied");
  });

  it("lets middleware modify the response headers after next", async () => {
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: headerMiddleware })),
      noStatic,
    );
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-mw")).toBe("yes");
  });

  it("hands middleware a mutable copy of the static response", async () => {
    const original = new Response("static-body", {
      headers: { "content-type": "text/plain", "x-static": "kept" },
      status: 201,
      statusText: "Created Here",
    });
    original.headers.append("set-cookie", "first=1; Path=/");
    original.headers.append("set-cookie", "second=2; Path=/");
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: headerMiddleware })),
      () => original,
    );
    const res = await handler(new Request("http://localhost/static"));
    expect(res).not.toBe(original);
    expect(res.status).toBe(201);
    expect(res.statusText).toBe("Created Here");
    expect(res.headers.get("x-static")).toBe("kept");
    expect(res.headers.get("x-mw")).toBe("yes");
    expect(res.headers.getSetCookie()).toEqual(["first=1; Path=/", "second=2; Path=/"]);
    expect(original.headers.get("x-mw")).toBeNull();
    expect(await res.text()).toBe("static-body");
  });

  it("hands middleware a mutable copy of a bodyless static response", async () => {
    const original = new Response(null, { headers: { etag: '"v1"' }, status: 304 });
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: headerMiddleware })),
      () => original,
    );
    const res = await handler(new Request("http://localhost/static"));
    expect(res).not.toBe(original);
    expect(res.status).toBe(304);
    expect(res.headers.get("etag")).toBe('"v1"');
    expect(res.headers.get("x-mw")).toBe("yes");
    expect(res.body).toBeNull();
  });

  it("answers repeated next calls with the same mutable response", async () => {
    let calls = 0;
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: repeatedNextMiddleware })),
      () => {
        calls += 1;
        return new Response("static-body");
      },
    );
    const res = await handler(new Request("http://localhost/static"));
    expect(calls).toBe(1);
    expect(res.headers.get("x-mw")).toBe("yes");
    expect(await res.text()).toBe("static-body");
  });

  it("applies middleware to static responses", async () => {
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: denyMiddleware })),
      async () => {
        await Promise.resolve();
        return new Response("static-body");
      },
    );
    const res = await handler(new Request("http://localhost/static"));
    expect(res.status).toBe(403);
  });

  it("answers 500 when middleware does not return a Response", async () => {
    const middleware = (async () => {
      await Promise.resolve();
      return "not a response";
    }) as unknown as Middleware;
    const handler = createRuntimeHandler(fakeApp(fakeEntry({ middleware })), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe("internal error");
  });
});

describe("createRuntimeHandler backend dispatch", () => {
  it("returns the endpoint response with its status and headers untouched", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/api/echo", { method: "POST" }));
    expect(res.status).toBe(201);
    expect(res.headers.get("x-api")).toBe("runtime");
    expect(await res.text()).toBe("posted");
  });

  it("falls through to pages when no endpoint matches", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/api/echo", { method: "DELETE" }));
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("nf-body");
  });

  it("does not apply middleware to endpoint responses", async () => {
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: denyMiddleware })),
      noStatic,
    );
    const res = await handler(new Request("http://localhost/api/echo", { method: "POST" }));
    expect(res.status).toBe(201);
    expect(await res.text()).toBe("posted");
  });

  it("checks endpoints before static files", async () => {
    const entry = fakeEntry({
      executeBackend: async () => {
        await Promise.resolve();
        return new Response("from endpoint");
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry), async () => {
      await Promise.resolve();
      return new Response("static-body");
    });
    const res = await handler(new Request("http://localhost/static"));
    expect(await res.text()).toBe("from endpoint");
  });
});

describe("createRuntimeHandler paths and documents", () => {
  it("normalizes a trailing slash before resolving and routing", async () => {
    const seen: string[] = [];
    const resolver = async (pathname: string): Promise<Response | null> => {
      await Promise.resolve();
      seen.push(pathname);
      return null;
    };
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), resolver);
    const res = await handler(new Request("http://localhost/live/"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("live-body");
    expect(seen).toEqual(["/live"]);
  });

  it("passes the root pathname to the static resolver unchanged", async () => {
    const seen: string[] = [];
    const resolver = async (pathname: string): Promise<Response | null> => {
      await Promise.resolve();
      seen.push(pathname);
      return null;
    };
    const handler = createRuntimeHandler(fakeApp(fakeEntry(), false), resolver);
    const res = await handler(new Request("http://localhost/"));
    expect(res.status).toBe(404);
    expect(seen).toEqual(["/"]);
  });

  it("renders the not-found page through the /404 route", async () => {
    const calls: string[][] = [];
    const entry = fakeEntry({
      renderRoute: async (pattern, pathname) => {
        await Promise.resolve();
        calls.push([pattern, pathname]);
        return rendered("not found title", "nf-body");
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry), noStatic);
    const res = await handler(new Request("http://localhost/nope"));
    expect(res.status).toBe(404);
    expect(calls).toEqual([["/404", "/404"]]);
  });

  it("includes the client loader when a runtime page has islands", async () => {
    const withIsland = rendered("live title", "live-body");
    withIsland.page.islands.push({
      id: 0,
      name: "Badge",
      props: "{}",
      src: "/assets/islands/Badge.js",
      trigger: "load",
    });
    const entry = fakeEntry({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        return withIsland;
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(await res.text()).toMatch(
      /<script type="module" src="\/assets\/client\.js" nonce="[A-Za-z0-9_-]+"><\/script>/u,
    );
  });
});

describe("createRuntimeHandler methods", () => {
  it("answers 404 for non-GET/HEAD methods on pages of both modes", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const postedSsr = await handler(new Request("http://localhost/live", { method: "POST" }));
    expect(postedSsr.status).toBe(404);
    expect(await postedSsr.text()).toContain("nf-body");
    const postedSsg = await handler(new Request("http://localhost/static", { method: "POST" }));
    expect(postedSsg.status).toBe(404);
    expect(await postedSsg.text()).toContain("nf-body");
    const deleted = await handler(new Request("http://localhost/live", { method: "DELETE" }));
    expect(deleted.status).toBe(404);
  });

  it("still renders pages for HEAD requests", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/live", { method: "HEAD" }));
    expect(res.status).toBe(200);
  });
});
