import { createMemorySessionStore, createSessionManager } from "@kamski-js/backend";
import { h } from "preact";
import { describe, expect, it, vi } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";
import {
  createRuntimeHandler,
  type RuntimeApp,
  type RuntimeEntry,
} from "../src/routing/runtime.ts";

const T0 = 1_700_000_000_000;

interface Data {
  userId: string;
}

function appWith(entry: RuntimeEntry): RuntimeApp {
  return {
    config: resolveConfig({ title: "runtime session cookies" }),
    entry,
    hasError: false,
    hasNotfound: false,
    pages: createRouter([{ pattern: "/account", value: "/account" }]),
  };
}

function entryReadingSession(
  read: (request: Request) => Promise<unknown>,
  fail: boolean,
): RuntimeEntry {
  return {
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    middleware: null,
    renderRoute: async () => {
      await Promise.resolve();
      return { skipped: true };
    },
    renderRuntimeRoute: async (...args) => {
      await read(args[3]);
      if (fail) {
        throw new Error("render failed");
      }
      return {
        meta: undefined,
        page: renderPage(h("main", null, "account-body")),
        title: "account",
      };
    },
  };
}

const noStatic = async (): Promise<Response | null> => {
  await Promise.resolve();
  return null;
};

describe("queued session cookies on page responses", () => {
  it("attaches sliding renewal cookies to an SSR page response", async () => {
    const sessions = createSessionManager<Data>({
        secret: "test-secret",
        slidingExpiration: true,
        store: createMemorySessionStore<Data>(),
        ttlSeconds: 3600,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = setCookie.slice(0, setCookie.indexOf(";")),
        handler = createRuntimeHandler(
          appWith(entryReadingSession(async (request) => sessions.readSession(request), false)),
          noStatic,
        );
      now.mockReturnValue(T0 + 2000 * 1000);
      const response = await handler(
        new Request("http://localhost/account", { headers: { cookie: pair } }),
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("account-body");
      const cookies = response.headers.getSetCookie();
      expect(cookies).toHaveLength(2);
      expect(cookies[0]).toContain(`${pair};`);
      expect(cookies[0]).toContain("Max-Age=3600");
      expect(cookies[1]).toContain("kamski_csrf=");
    } finally {
      now.mockRestore();
    }
  });

  it("attaches sliding renewal cookies to the 500 page response", async () => {
    const sessions = createSessionManager<Data>({
        secret: "test-secret",
        slidingExpiration: true,
        store: createMemorySessionStore<Data>(),
        ttlSeconds: 3600,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = setCookie.slice(0, setCookie.indexOf(";")),
        handler = createRuntimeHandler(
          appWith(entryReadingSession(async (request) => sessions.readSession(request), true)),
          noStatic,
        );
      now.mockReturnValue(T0 + 2000 * 1000);
      const response = await handler(
        new Request("http://localhost/account", { headers: { cookie: pair } }),
      );
      expect(response.status).toBe(500);
      expect(response.headers.getSetCookie()).toHaveLength(2);
      expect(response.headers.get("set-cookie")).toContain(`${pair};`);
    } finally {
      now.mockRestore();
    }
  });

  it("sets no cookie on a page response without a session read", async () => {
    const handler = createRuntimeHandler(
      appWith(entryReadingSession(async () => Promise.resolve(null), false)),
      noStatic,
    );
    const response = await handler(new Request("http://localhost/account"));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
