import { describe, expect, it } from "vite-plus/test";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";
import type { ApiContext, ApiModule } from "../src/manifest.ts";
import { renderPage } from "../src/render.ts";
import { createRouter } from "../src/router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "../src/runtime.ts";
import { executeRuntimeApi, type Middleware } from "../src/runtime-api.ts";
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
    executeRuntimeApiAt: async (_pattern, _params, request) => {
      await Promise.resolve();
      return request.method === "POST"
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
      return { skipped: true };
    },
    ...overrides,
  };
}

function fakeApp(entry: RuntimeEntry, hasNotfound = true): RuntimeApp {
  return {
    apis: createRouter([{ pattern: "/api/echo", value: "/api/echo" }]),
    config,
    entry,
    hasNotfound,
    pages: createRouter([
      { pattern: "/live", value: "/live" },
      { pattern: "/plain", value: "/plain" },
      { pattern: "/static", value: "/static" },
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

  it("answers a plain 404 when the 404 page itself is skipped", async () => {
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

  it("returns the api response with its status and headers untouched", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/api/echo", { method: "POST" }));
    expect(res.status).toBe(201);
    expect(res.headers.get("x-api")).toBe("runtime");
    expect(await res.text()).toBe("posted");
  });

  it("answers 404 when the api route has no handler for the method", async () => {
    const handler = createRuntimeHandler(fakeApp(fakeEntry()), noStatic);
    const res = await handler(new Request("http://localhost/api/echo", { method: "DELETE" }));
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

describe("executeRuntimeApi", () => {
  it("calls the handler for the request method with params and request", async () => {
    const mod: ApiModule = {
      POST: (context: ApiContext) =>
        Response.json(
          { id: context.params.id, method: context.request.method },
          { headers: { "x-made": "yes" }, status: 201 },
        ),
    };
    const response = await executeRuntimeApi(mod, "/api/items/[id]", {
      params: { id: "7" },
      request: new Request("http://localhost/api/items/7", { method: "POST" }),
    });
    expect(response?.status).toBe(201);
    expect(response?.headers.get("x-made")).toBe("yes");
    expect(await response?.text()).toBe('{"id":"7","method":"POST"}');
  });

  it("awaits an async handler and returns its Response", async () => {
    const mod: ApiModule = {
      POST: async (context: ApiContext) => {
        await Promise.resolve();
        return Response.json({ id: context.params.id }, { status: 202 });
      },
    };
    const response = await executeRuntimeApi(mod, "/api/items/[id]", {
      params: { id: "9" },
      request: new Request("http://localhost/api/items/9", { method: "POST" }),
    });
    expect(response?.status).toBe(202);
    expect(await response?.text()).toBe('{"id":"9"}');
  });

  it("returns null when the method is not exported or not a function", async () => {
    const mod: ApiModule = { GET: () => new Response("ok"), POST: "not a function" };
    const missing = await executeRuntimeApi(mod, "/api/x", {
      params: {},
      request: new Request("http://localhost/api/x", { method: "DELETE" }),
    });
    expect(missing).toBeNull();
    const notFunction = await executeRuntimeApi(mod, "/api/x", {
      params: {},
      request: new Request("http://localhost/api/x", { method: "POST" }),
    });
    expect(notFunction).toBeNull();
  });

  it("throws a TypeError when the handler does not return a Response", async () => {
    const mod: ApiModule = {
      GET: () => "nope" as unknown as Response,
    };
    await expect(
      executeRuntimeApi(mod, "/api/bad", {
        params: {},
        request: new Request("http://localhost/api/bad"),
      }),
    ).rejects.toThrow(
      new TypeError("api route /api/bad (http://localhost/api/bad): GET must return a Response"),
    );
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
