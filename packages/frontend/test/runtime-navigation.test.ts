import { h } from "preact";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import type { Middleware } from "../src/routing/middleware.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";
import {
  createRuntimeHandler,
  type RuntimeApp,
  type RuntimeEntry,
} from "../src/routing/runtime.ts";

function rendered(title: string, html: string) {
  return { meta: undefined, page: renderPage(h("main", null, html)), title };
}

function baseEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return {
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    middleware: null,
    renderRoute: async () => {
      await Promise.resolve();
      return rendered("not found title", "nf-body");
    },
    renderRuntimeRoute: async () => {
      await Promise.resolve();
      return rendered("live title", "live-body");
    },
    ...overrides,
  };
}

function navApp(entry: RuntimeEntry, clientNavigation: boolean): RuntimeApp {
  return {
    config: resolveConfig({ clientNavigation, title: "runtime nav" }),
    entry,
    hasError: false,
    hasNotfound: true,
    pages: createRouter([
      { pattern: "/live", value: "/live" },
      { pattern: "/static", value: "/static" },
    ]),
  };
}

const noStatic = async (): Promise<Response | null> => {
  await Promise.resolve();
  return null;
};

async function* streamBody(): AsyncGenerator<string, [], undefined> {
  await Promise.resolve();
  yield "<p>stream-body</p>";
  return [];
}

function streamEntry(): RuntimeEntry {
  return baseEntry({
    renderRuntimeRoute: async () => {
      await Promise.resolve();
      return { stream: { body: streamBody(), meta: undefined, title: "stream title" } };
    },
  });
}

describe("createRuntimeHandler client navigation documents", () => {
  it("loads the client script for navigation on an island-less page when enabled", async () => {
    const handler = createRuntimeHandler(navApp(baseEntry(), true), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    const html = await res.text();
    expect(html).toContain('<script type="module" src="/assets/client.js"></script>');
    expect(html).toContain("live-body");
  });

  it("does not load the client script on an island-less page when disabled", async () => {
    const handler = createRuntimeHandler(navApp(baseEntry(), false), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    const html = await res.text();
    expect(html).not.toContain('src="/assets/client.js"');
    expect(html).toContain("live-body");
  });
});

describe("createRuntimeHandler streaming documents", () => {
  it("answers a stream with the html content type and the navigation script when enabled", async () => {
    const handler = createRuntimeHandler(navApp(streamEntry(), true), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toContain("stream-body");
    expect(html).toContain('<script type="module" src="/assets/client.js"></script>');
  });

  it("answers a stream without the navigation script when disabled", async () => {
    const handler = createRuntimeHandler(navApp(streamEntry(), false), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toContain("stream-body");
    expect(html).not.toContain('src="/assets/client.js"');
  });
});

describe("createRuntimeHandler error and method handling", () => {
  it("renders the error page through the /500 route when a page throws", async () => {
    const calls: string[] = [];
    const entry = baseEntry({
      renderRoute: async (pattern) => {
        await Promise.resolve();
        calls.push(pattern);
        return rendered("error title", "error-body");
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("render boom");
      },
    });
    const app = navApp(entry, false);
    app.hasError = true;
    const handler = createRuntimeHandler(app, noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("error-body");
    expect(calls).toEqual(["/500"]);
  });

  it("does not serve static files for POST requests", async () => {
    const entry = baseEntry({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        return { skipped: true };
      },
    });
    const handler = createRuntimeHandler(navApp(entry, false), async () => {
      await Promise.resolve();
      return new Response("static-body");
    });
    const res = await handler(new Request("http://localhost/static", { method: "POST" }));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("static-body");
  });

  it("reports the middleware contract error to the error hook", async () => {
    const errors: unknown[] = [];
    const middleware = (async () => {
      await Promise.resolve();
      return "not a response";
    }) as unknown as Middleware;
    const app = navApp(baseEntry({ middleware }), false);
    app.hooks = {
      onError: (error) => {
        errors.push(error);
      },
    };
    const handler = createRuntimeHandler(app, noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
    expect((errors[0] as TypeError).message).toBe("middleware must return a Response");
  });
});
