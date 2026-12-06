import { describe, expect, it } from "vite-plus/test";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";
import { renderPage } from "../src/render.ts";
import { createRouter } from "../src/router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "../src/runtime.ts";
import type { Middleware } from "../src/runtime-api.ts";
import { h } from "preact";

const config: KamskiConfig = resolveConfig({ title: "runtime test" });

function rendered(title: string, html: string, meta?: { description: string }) {
  return {
    meta,
    page: renderPage(h("main", null, html)),
    title,
  };
}

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return {
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      return pathname === "/api/echo" && request.method === "POST"
        ? new Response("posted", { headers: { "x-api": "runtime" }, status: 201 })
        : null;
    },
    middleware: null,
    renderRoute: async () => {
      await Promise.resolve();
      return rendered("not found title", "nf-body");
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
  };
}

function fakeApp(entry: RuntimeEntry, hasNotfound = true): RuntimeApp {
  return {
    config,
    entry,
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

const noStatic = async (): Promise<Response | null> => {
  await Promise.resolve();
  return null;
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

  it("renders prerender = false pages with their meta", async () => {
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

  it("falls back to the 404 page for prerendered pages and unknown paths", async () => {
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
  });

  it("answers with the 404 page when load reports notFound", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/missing"));
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("nf-body");
  });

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

  it("does not apply middleware to static responses", async () => {
    const handler = createRuntimeHandler(
      fakeApp(fakeEntry({ middleware: denyMiddleware })),
      async () => {
        await Promise.resolve();
        return new Response("static-body");
      },
    );
    const res = await handler(new Request("http://localhost/static"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("static-body");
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
    expect(await res.text()).toBe("middleware must return a Response");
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

describe("createRuntimeHandler errors", () => {
  it("answers 500 with the message when rendering throws an Error", async () => {
    const entry = fakeEntry({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("render boom");
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("render boom");
  });

  it("answers 500 with String(error) when rendering throws a non-Error", async () => {
    const entry = fakeEntry({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        const failure: unknown = "string failure";
        throw failure;
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("string failure");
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
    expect(await res.text()).toContain('<script type="module" src="/assets/client.js"></script>');
  });
});
