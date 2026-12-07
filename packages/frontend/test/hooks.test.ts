import { describe, expect, it } from "vite-plus/test";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";
import {
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  responseSnapshot,
  type RequestSnapshot,
  type ResponseSnapshot,
  type RuntimeHooks,
} from "../src/hooks.ts";
import { renderPage } from "../src/render.ts";
import { createRouter } from "../src/router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "../src/runtime.ts";
import { h } from "preact";

describe("hasHookCallbacks", () => {
  it("is false for an empty hooks object and true when any callback exists", () => {
    expect(hasHookCallbacks({})).toBe(false);
    expect(hasHookCallbacks({ onRequest: () => {} })).toBe(true);
    expect(hasHookCallbacks({ onResponse: () => {} })).toBe(true);
    expect(hasHookCallbacks({ onError: () => {} })).toBe(true);
  });
});

describe("snapshots", () => {
  it("freezes snapshots and copies the headers", () => {
    const request = new Request("http://localhost/x", {
      headers: { "x-trace": "t1" },
      method: "POST",
    });
    const snapshot = requestSnapshot(request);
    expect(snapshot.method).toBe("POST");
    expect(snapshot.url).toBe("http://localhost/x");
    expect(Object.isFrozen(snapshot)).toBe(true);
    snapshot.headers.set("x-trace", "forged");
    expect(request.headers.get("x-trace")).toBe("t1");
    const response = responseSnapshot(new Response("x", { status: 201 }));
    expect(response.status).toBe(201);
    expect(Object.isFrozen(response)).toBe(true);
  });

  it("swallows hook exceptions and tolerates missing hooks", () => {
    const snapshot = requestSnapshot(new Request("http://localhost/x"));
    const throwing: RuntimeHooks = {
      onError: () => {
        throw new Error("hook boom");
      },
      onRequest: () => {
        throw new Error("hook boom");
      },
      onResponse: () => {
        throw new Error("hook boom");
      },
    };
    expect(() => {
      notifyRequest(throwing, snapshot);
      notifyResponse(throwing, snapshot, new Response("x"));
      notifyError(throwing, snapshot, new Error("e"));
      notifyRequest({}, snapshot);
      notifyResponse({}, snapshot, new Response("x"));
      notifyError({}, snapshot, new Error("e"));
    }).not.toThrow();
  });
});

const config: KamskiConfig = resolveConfig({ title: "hooks test" });

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return {
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      return pathname === "/api/echo" ? new Response("posted", { status: 201 }) : null;
    },
    middleware: null,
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
  };
}

function fakeApp(entry: RuntimeEntry, hooks: RuntimeHooks | null): RuntimeApp {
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

const noStatic = async (): Promise<Response | null> => {
  await Promise.resolve();
  return null;
};

interface Recorded {
  requests: RequestSnapshot[];
  responses: ResponseSnapshot[];
  errors: unknown[];
}

function recorder(): { hooks: RuntimeHooks; recorded: Recorded } {
  const recorded: Recorded = { errors: [], requests: [], responses: [] };
  const hooks: RuntimeHooks = {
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

  it("stays silent when hooks are null or absent", async () => {
    const withNull = createRuntimeHandler(fakeApp(fakeEntry(), null), noStatic);
    expect((await withNull(new Request("http://localhost/live"))).status).toBe(200);
    const app = fakeApp(fakeEntry(), null);
    delete app.hooks;
    const absent = createRuntimeHandler(app, noStatic);
    expect((await absent(new Request("http://localhost/live"))).status).toBe(200);
  });
});
