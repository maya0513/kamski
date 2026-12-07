import { describe, expect, it } from "vite-plus/test";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";
import {
  createRuntimeHandler,
  type RuntimeApp,
  type RuntimeEntry,
} from "../src/routing/runtime.ts";
import { h } from "preact";

const config: KamskiConfig = resolveConfig({ title: "runtime errors test" });

function rendered(title: string, html: string) {
  return {
    meta: undefined,
    page: renderPage(h("main", null, html)),
    title,
  };
}

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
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

function fakeApp(entry: RuntimeEntry): RuntimeApp {
  return {
    config,
    entry,
    hasError: false,
    hasNotfound: true,
    pages: createRouter([{ pattern: "/live", value: "/live" }]),
  };
}

const noStatic = async (): Promise<Response | null> => {
  await Promise.resolve();
  return null;
};

describe("createRuntimeHandler errors", () => {
  it("answers 500 with a generic body when rendering throws an Error", async () => {
    const entry = fakeEntry({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("render boom");
      },
    });
    const handler = createRuntimeHandler(fakeApp(entry), noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("internal error");
  });

  it("answers 500 with a generic body when rendering throws a non-Error", async () => {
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
    expect(await res.text()).toBe("internal error");
  });

  it("renders the custom _500 page when the app has one", async () => {
    const entry = fakeEntry({
      renderRoute: async (pattern) => {
        await Promise.resolve();
        return pattern === "/500"
          ? rendered("error title", "custom-error-body")
          : rendered("not found title", "nf-body");
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("render boom");
      },
    });
    const app = fakeApp(entry);
    app.hasError = true;
    const handler = createRuntimeHandler(app, noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toContain("custom-error-body");
  });

  it("falls back to the text 500 when the _500 page itself fails", async () => {
    const entry = fakeEntry({
      renderRoute: async () => {
        await Promise.resolve();
        throw new Error("error page boom");
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("render boom");
      },
    });
    const app = fakeApp(entry);
    app.hasError = true;
    const handler = createRuntimeHandler(app, noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("internal error");
  });

  it("falls back to the text 500 when the _500 route skips rendering", async () => {
    const entry = fakeEntry({
      renderRoute: async () => {
        await Promise.resolve();
        return { skipped: true };
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("render boom");
      },
    });
    const app = fakeApp(entry);
    app.hasError = true;
    const handler = createRuntimeHandler(app, noStatic);
    const res = await handler(new Request("http://localhost/live"));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("internal error");
  });
});
