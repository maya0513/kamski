import { describe, expect, it } from "vite-plus/test";
import { resolveConfig, type KamskiConfig } from "./config.ts";
import type { RequestSnapshot, ResponseSnapshot, DispatchHooks } from "./index.ts";
import { renderPage } from "./render/render.ts";
import { createRouter } from "./routing/router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "./routing/runtime.ts";
import { h } from "preact";
import { fakeEntry as fakeEntryBase, noStatic } from "./runtime.test-helpers.ts";

const config: KamskiConfig = resolveConfig({ title: "hooks test" });

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return fakeEntryBase({
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      return pathname === "/api/echo" ? new Response("posted", { status: 201 }) : null;
    },
    renderRoute: async () => {
      await Promise.resolve();
      return { meta: undefined, page: renderPage(h("main", null, "nf")), title: "nf" };
    },
    renderRuntimeRoute: async (pattern) => {
      await Promise.resolve();
      if (pattern === "/boom") {
        throw new Error("render boom");
      }
      return { meta: undefined, page: renderPage(h("main", null, "live")), title: "live" };
    },
    ...overrides,
  });
}

function fakeApp(entry: RuntimeEntry, hooks: DispatchHooks | null): RuntimeApp {
  return {
    config,
    entry,
    hasError: false,
    hasNotfound: false,
    hooks,
    pages: createRouter([
      { pattern: "/live", value: "/live" },
      { pattern: "/boom", value: "/boom" },
    ]),
  };
}

interface Recorded {
  requests: RequestSnapshot[];
  responses: ResponseSnapshot[];
  errors: unknown[];
}

function recorder(): { hooks: DispatchHooks; recorded: Recorded } {
  const recorded: Recorded = { errors: [], requests: [], responses: [] };
  const hooks: DispatchHooks = {
    onError: (error) => {
      recorded.errors.push(error);
    },
    onRequest: (request) => {
      recorded.requests.push(request);
    },
    onResponse: (response) => {
      recorded.responses.push(response);
    },
  };
  return { hooks, recorded };
}

describe("runtime observability hooks", () => {
  it("notifies for page responses handled by the runtime itself", async () => {
    const { hooks, recorded } = recorder();
    const handler = createRuntimeHandler(fakeApp(fakeEntry(), hooks), noStatic);
    const response = await handler(new Request("http://localhost/live"));
    expect(response.status).toBe(200);
    expect(recorded.requests).toHaveLength(1);
    expect(recorded.responses.map((r) => r.status)).toEqual([200]);
    expect(recorded.errors).toHaveLength(0);
  });

  it("notifies for static responses too", async () => {
    const { hooks, recorded } = recorder();
    const handler = createRuntimeHandler(fakeApp(fakeEntry(), hooks), async () => {
      await Promise.resolve();
      return new Response("robots", { status: 200 });
    });
    const response = await handler(new Request("http://localhost/robots.txt"));
    expect(response.status).toBe(200);
    expect(recorded.responses.map((r) => r.status)).toEqual([200]);
  });

  it("does not notify for backend-handled requests (the dispatcher notifies instead)", async () => {
    const { hooks, recorded } = recorder();
    const handler = createRuntimeHandler(fakeApp(fakeEntry(), hooks), noStatic);
    const response = await handler(new Request("http://localhost/api/echo"));
    expect(response.status).toBe(201);
    expect(recorded.requests).toHaveLength(0);
    expect(recorded.responses).toHaveLength(0);
  });

  it("notifies onError and answers 500 when rendering throws", async () => {
    const { hooks, recorded } = recorder();
    const handler = createRuntimeHandler(fakeApp(fakeEntry(), hooks), noStatic);
    const response = await handler(new Request("http://localhost/boom"));
    expect(response.status).toBe(500);
    expect(recorded.errors).toHaveLength(1);
    expect((recorded.errors[0] as Error).message).toBe("render boom");
    expect(recorded.responses).toHaveLength(0);
  });

  it("passes one request-scoped view of the entry ctx to every hook", async () => {
    const ctx = { tag: "app-ctx" };
    const seen: unknown[] = [];
    const hooks: DispatchHooks = {
      onError: (_error, _request, innerCtx) => {
        seen.push(innerCtx);
      },
      onRequest: (_request, innerCtx) => {
        seen.push(innerCtx);
      },
      onResponse: (_response, _request, innerCtx) => {
        seen.push(innerCtx);
      },
    };
    const entry = fakeEntry({
      getCtx: async () => {
        await Promise.resolve();
        return ctx;
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry, hooks), noStatic);
    expect((await handler(new Request("http://localhost/live"))).status).toBe(200);
    expect((await handler(new Request("http://localhost/boom"))).status).toBe(500);
    expect(seen.length).toBeGreaterThan(0);
    expect(
      seen.every(
        (entry2) =>
          typeof entry2 === "object" &&
          entry2 !== null &&
          (entry2 as { tag: string }).tag === "app-ctx",
      ),
    ).toBe(true);
    expect(new Set(seen).size).toBe(2);
  });

  it("passes undefined ctx when the entry exposes none", async () => {
    const seen: unknown[] = [];
    const hooks: DispatchHooks = {
      onRequest: (_request, innerCtx) => {
        seen.push(innerCtx);
      },
    };
    const handler = createRuntimeHandler(fakeApp(fakeEntry(), hooks), noStatic);
    expect((await handler(new Request("http://localhost/live"))).status).toBe(200);
    expect(seen).toEqual([undefined]);
  });

  it("notifies onError with an undefined ctx when getCtx throws", async () => {
    const seen: string[] = [];
    const hooks: DispatchHooks = {
      onError: (error, _request, innerCtx) => {
        seen.push(`error:${(error as Error).message}:ctx=${String(innerCtx)}`);
      },
      onRequest: () => {
        seen.push("request");
      },
    };
    const entry = fakeEntry({
      executeBackend: async () => {
        await Promise.resolve();
        seen.push("backend");
        return null;
      },
      getCtx: async () => {
        await Promise.resolve();
        throw new Error("ctx boom");
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry, hooks), noStatic);
    expect((await handler(new Request("http://localhost/live"))).status).toBe(500);
    expect(seen).toEqual(["error:ctx boom:ctx=undefined"]);
  });

  it("notifies onError without onRequest when the backend throws", async () => {
    const seen: string[] = [];
    const hooks: DispatchHooks = {
      onError: (error, _request, innerCtx) => {
        seen.push(`error:${(error as Error).message}:ctx=${String(innerCtx)}`);
      },
      onRequest: () => {
        seen.push("request");
      },
    };
    const entry = fakeEntry({
      executeBackend: async () => {
        await Promise.resolve();
        throw new Error("backend boom");
      },
      getCtx: async () => {
        await Promise.resolve();
        return "app-ctx";
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry, hooks), noStatic);
    expect((await handler(new Request("http://localhost/live"))).status).toBe(500);
    expect(seen).toEqual(["error:backend boom:ctx=app-ctx"]);
  });

  it("stays silent when hooks are null or absent", async () => {
    const withNull = createRuntimeHandler(fakeApp(fakeEntry(), null), noStatic);
    expect((await withNull(new Request("http://localhost/live"))).status).toBe(200);
    const app = fakeApp(fakeEntry(), null);
    delete app.hooks;
    const absent = createRuntimeHandler(app, noStatic);
    expect((await absent(new Request("http://localhost/live"))).status).toBe(200);
  });
});
