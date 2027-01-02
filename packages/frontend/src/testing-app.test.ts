import { describe, expect, it } from "vite-plus/test";
import { createMemoryPageCacheStore, type PageCacheStore } from "@kamski-js/stores";
import { resolveConfig } from "./config.ts";
import { fakeEntry, rendered } from "./runtime.test-helpers.ts";
import {
  createTestApp,
  createTestPageCacheStore,
  type TestAppDeclaration,
  type TestEntry,
} from "./testing-app.ts";
import type { ApiClientOptions } from "./client/api-client.ts";

function memoryStore(): PageCacheStore {
  return createMemoryPageCacheStore();
}

function declaration(
  overrides: Partial<TestEntry<{ marker: string }>> = {},
): TestAppDeclaration<ApiClientOptions, { marker: string }> {
  const entry: TestEntry<{ marker: string }> = {
    ...fakeEntry({
      executeBackend: async (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/api/login") {
          return new Response("ok", {
            headers: { "set-cookie": "session=abc; Path=/; HttpOnly" },
          });
        }
        if (path === "/api/echo") {
          return Response.json({
            cookie: request.headers.get("cookie"),
            csrf: request.headers.get("x-kamski-csrf"),
          });
        }
        if (path === "/api/events") {
          return new Response("event: tick\ndata: one\ndata: two\n\n: ping\n\n", {
            headers: { "content-type": "text/event-stream" },
          });
        }
        if (path === "/api/empty-events") {
          return new Response(null, { status: 204 });
        }
        return null;
      },
      renderRuntimeRoute: async () => rendered("live", "live-body"),
    }),
    createTestInstance: async () => ({
      clientEnv: { APP_ENV: "test" },
      ctx: { marker: "ctx" },
      pageCacheStore: memoryStore(),
    }),
    ...overrides,
  };
  return {
    config: resolveConfig(),
    createClient: (options) => options,
    entry,
    hasError: false,
    hasNotfound: false,
    pages: ["/live"],
  };
}

describe("createTestApp", () => {
  it("dispatches pages and endpoints with a cookie jar and csrf token", async () => {
    const app = await createTestApp(declaration(), { clientIp: "203.0.113.1" });
    expect(app.ctx).toEqual({ marker: "ctx" });
    expect(app.clientEnv).toEqual({ APP_ENV: "test" });
    const page = await app.request("/live");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("live-body");

    await app.fetch("/api/login", { method: "POST" });
    expect(app.cookieValue("session")).toBe("abc");
    app.setCookie("kamski_csrf=token-1; Path=/");
    expect(app.cookieHeader()).toContain("session=abc");
    expect(app.client.csrfToken?.()).toBe("token-1");
    expect(app.client.baseUrl).toBeUndefined();

    const echo = await app.client.fetch?.("http://localhost/api/echo", {
      headers: { "x-kamski-csrf": app.client.csrfToken?.() ?? "" },
    });
    expect(await echo?.json()).toEqual({
      cookie: "session=abc; kamski_csrf=token-1",
      csrf: "token-1",
    });

    app.setCookie("session=; Path=/");
    expect(app.cookieValue("session")).toBeUndefined();
    app.setCookie("kamski_csrf=gone; Max-Age=0");
    expect(app.cookieValue("kamski_csrf")).toBeUndefined();
    app.setCookie("plain");
    app.setCookie("temp=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    expect(app.cookieValue("temp")).toBeUndefined();
    app.setCookie("keep=1");
    app.clearCookies();
    expect(app.cookieHeader()).toBe("");
    await app.drainAfter(10);
    await app.drainJobs();
  });

  it("serves static files through the declared resolver", async () => {
    const app = await createTestApp({
      ...declaration(),
      staticResolver: async (pathname) =>
        pathname === "/hello.txt" ? new Response("static hello") : null,
    });
    const response = await app.request("/hello.txt");
    expect(await response.text()).toBe("static hello");
  });
});

describe("createTestApp transports", () => {
  it("streams server-sent events to the generated client transport", async () => {
    const app = await createTestApp(declaration());
    const source = app.client.eventSource?.("http://localhost/api/events");
    const received = await new Promise<string>((resolve) => {
      source?.addEventListener("tick", (event) => {
        resolve(event.data);
      });
    });
    expect(received).toBe("one\ntwo");
    const ignored = (): void => {
      expect(source).toBeDefined();
    };
    source?.removeEventListener("tick", ignored);
    source?.close();
  });

  it("reports an error for an empty event stream", async () => {
    const app = await createTestApp(declaration());
    const source = app.client.eventSource?.("http://localhost/api/empty-events");
    const received = await new Promise<string>((resolve) => {
      source?.addEventListener("error", (event) => {
        resolve(event.data);
      });
    });
    expect(received).toBe("");
    source?.close();
  });

  it("reports an error when the event request fails", async () => {
    const app = await createTestApp(declaration(), { baseUrl: "not a url" });
    const source = app.client.eventSource?.("/api/events");
    const received = await new Promise<string>((resolve) => {
      source?.addEventListener("error", (event) => {
        resolve(event.data);
      });
    });
    expect(received).toBe("");
    source?.close();
  });
});

describe("createTestApp sockets", () => {
  it("bridges websockets to the entry socket dispatch", async () => {
    const app = await createTestApp(
      declaration({
        executeSocket: async (request, transport) => {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
          });
          const socket = transport as {
            onClose(listener: () => void): void;
            onMessage(listener: (text: string) => void): void;
            send(text: string): void;
          };
          socket.onMessage((text) => {
            socket.send(`${new URL(request.url).pathname}:${text}`);
          });
          socket.onClose(() => {
            socket.send("server-closed");
          });
          return { accepted: true, headers: {}, setCookies: ["socket=1; Path=/"] };
        },
      }),
      { clientIp: "203.0.113.2" },
    );
    app.setCookie("session=abc");
    const socket = app.client.webSocket?.("ws://localhost/api/socket");
    const received = new Promise<unknown>((resolve) => {
      socket?.addEventListener("message", (event) => {
        resolve(event.data);
      });
    });
    socket?.send("early");
    expect(await received).toBe("/api/socket:early");
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
    const second = new Promise<unknown>((resolve) => {
      socket?.addEventListener("message", (event) => {
        resolve(event.data);
      });
    });
    socket?.send("again");
    expect(await second).toBe("/api/socket:again");
    expect(app.cookieValue("socket")).toBe("1");
    socket?.close();
    socket?.close();
  });

  it("closes from the server side and reports a throwing socket dispatch", async () => {
    const closing = await createTestApp(
      declaration({
        executeSocket: async (_request, transport) => {
          const socket = transport as { close(): void };
          setTimeout(() => {
            socket.close();
            socket.close();
          }, 0);
          return true;
        },
      }),
    );
    const first = closing.client.webSocket?.("ws://localhost/api/socket");
    const closed = await new Promise<string>((resolve) => {
      first?.addEventListener("close", () => {
        resolve("closed");
      });
    });
    expect(closed).toBe("closed");

    const throwing = await createTestApp(
      declaration({
        executeSocket: async () => {
          throw new Error("socket boom");
        },
      }),
    );
    const second = throwing.client.webSocket?.("ws://localhost/api/socket");
    const failure = await new Promise<unknown>((resolve) => {
      second?.addEventListener("error", (event) => {
        resolve(event.data);
      });
    });
    expect(String(failure)).toContain("socket boom");
  });

  it("stays quiet when an event stream fails after close", async () => {
    const app = await createTestApp(
      declaration({
        renderRuntimeRoute: async () => {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 20);
          });
          throw new Error("late boom");
        },
      }),
    );
    const source = app.client.eventSource?.("http://localhost/live");
    source?.close();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });
  });

  it("reports socket errors for unmatched and rejected upgrades", async () => {
    const unmatched = await createTestApp(declaration({ executeSocket: async () => null }));
    const first = unmatched.client.webSocket?.("ws://localhost/api/socket");
    const firstError = await new Promise<unknown>((resolve) => {
      first?.addEventListener("error", (event) => {
        resolve(event.data);
      });
    });
    expect(String(firstError)).toContain("no socket endpoint matched");

    const rejected = await createTestApp(
      declaration({
        executeSocket: async () => ({ response: new Response("no", { status: 403 }) }),
      }),
    );
    const second = rejected.client.webSocket?.("ws://localhost/api/socket");
    const secondError = await new Promise<unknown>((resolve) => {
      second?.addEventListener("error", (event) => {
        resolve(event.data);
      });
    });
    expect(String(secondError)).toContain("rejected with 403");
  });
});

describe("createTestPageCacheStore", () => {
  it("expires entries by the injected clock and passes tags through", async () => {
    let now = 1000;
    const base = memoryStore();
    const store = createTestPageCacheStore(base, () => now);
    const page = { page: { bodyHtml: "cached", islands: [] }, title: "cached" };
    await store.set("key", page, { tags: ["t"], ttlMs: 500 });
    expect(await store.get("key")).toEqual(page);
    expect(await store.tagGenerations?.(["t"])).toEqual([0]);
    now = 1500;
    expect(await store.get("key")).toBeUndefined();
    await store.invalidateTags(["t"]);
    expect(store.scope).toBe("process");
  });

  it("works without tag generations on the base store", async () => {
    const base = memoryStore();
    delete base.tagGenerations;
    const store = createTestPageCacheStore(base, () => 0);
    expect(store.tagGenerations).toBeUndefined();
    expect(await store.get("missing")).toBeUndefined();
  });
});
