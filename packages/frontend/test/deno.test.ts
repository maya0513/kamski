import { cp, mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { h } from "preact";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { createDenoHandler, startDenoServer, type DenoApp } from "../src/deno.ts";
import { renderPage } from "../src/render.ts";
import type { RuntimeEntry } from "../src/runtime.ts";

const here = import.meta.dirname;
const globals = globalThis as Record<string, unknown>;

interface FakeDeno {
  handler: ((request: Request) => Promise<Response>) | null;
  options: { hostname: string; port: number } | null;
  shutdownCalled: boolean;
  api: {
    readFile(path: string): Promise<Uint8Array>;
    serve(
      options: { hostname: string; port: number },
      handler: (request: Request) => Promise<Response>,
    ): { addr: { port: number }; shutdown(): Promise<void> };
  };
}

function installFakeDeno(): FakeDeno {
  const fake: FakeDeno = {
    api: {
      readFile,
      serve: (options, handler) => {
        fake.handler = handler;
        fake.options = options;
        return {
          addr: { port: options.port },
          shutdown: async (): Promise<void> => {
            await Promise.resolve();
            fake.shutdownCalled = true;
          },
        };
      },
    },
    handler: null,
    options: null,
    shutdownCalled: false,
  };
  globals.Deno = fake.api;
  return fake;
}

afterEach(() => {
  delete globals.Deno;
});

function rendered(title: string, html: string) {
  return { meta: undefined, page: renderPage(h("main", null, html)), title };
}

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return {
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      return pathname === "/api/echo" && request.method === "POST"
        ? new Response("posted", { status: 201 })
        : null;
    },
    middleware: null,
    renderRoute: async () => {
      await Promise.resolve();
      return rendered("not found title", "nf-body");
    },
    renderRuntimeRoute: async (pattern) => {
      await Promise.resolve();
      return pattern === "/live" ? rendered("live title", "live-body") : { skipped: true };
    },
    ...overrides,
  };
}

async function makeStaticDir(): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-deno-"));
  await writeFile(join(dir, "index.html"), "static home");
  await writeFile(join(dir, "style.css"), "body { color: red; }");
  await writeFile(join(dir, "about.html"), "about page");
  await mkdir(join(dir, "docs"), { recursive: true });
  await writeFile(join(dir, "docs", "index.html"), "docs page");
  return dir;
}

function fakeApp(staticDir: string, entry: RuntimeEntry = fakeEntry()): DenoApp {
  return {
    config: resolveConfig({ title: "deno test" }),
    entry,
    hasError: false,
    hasNotfound: true,
    pages: ["/live"],
    staticDir,
  };
}

describe("createDenoHandler", () => {
  it("serves static files through Deno.readFile and falls through to the runtime", async () => {
    installFakeDeno();
    const handler = createDenoHandler(fakeApp(await makeStaticDir()));
    const css = await handler(new Request("http://localhost/style.css"));
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect(await css.text()).toBe("body { color: red; }");
    const home = await handler(new Request("http://localhost/"));
    expect(await home.text()).toBe("static home");
    const about = await handler(new Request("http://localhost/about"));
    expect(await about.text()).toBe("about page");
    const docs = await handler(new Request("http://localhost/docs"));
    expect(await docs.text()).toBe("docs page");
    const live = await handler(new Request("http://localhost/live"));
    expect(live.status).toBe(200);
    expect(await live.text()).toContain("live-body");
    const posted = await handler(
      new Request("http://localhost/api/echo", { body: "x", method: "POST" }),
    );
    expect(posted.status).toBe(201);
    const missing = await handler(new Request("http://localhost/unknown"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("nf-body");
  });

  it("passes entry hooks through to the runtime handler", async () => {
    installFakeDeno();
    const handler = createDenoHandler(fakeApp(await makeStaticDir(), fakeEntry({ hooks: {} })));
    const live = await handler(new Request("http://localhost/live"));
    expect(live.status).toBe(200);
  });

  it("fails explicitly when the Deno global is missing", () => {
    expect(() => createDenoHandler(fakeApp("/nowhere"))).toThrow(
      "@kamski-js/frontend/deno must run on the Deno runtime (global Deno not found)",
    );
  });
});

async function copyMiniApp(): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-deno-app-"));
  const app = join(dir, "app");
  await cp(join(here, "fixtures", "mini"), app, { recursive: true });
  return app;
}

describe("startDenoServer", () => {
  it("builds the app and serves it through Deno.serve", async () => {
    const fake = installFakeDeno();
    const server = await startDenoServer(await copyMiniApp(), { port: 0 });
    expect(server.port).toBe(0);
    expect(fake.options?.hostname).toBe("127.0.0.1");
    const { handler } = fake;
    if (handler === null) {
      throw new Error("serve was not called");
    }
    const home = await handler(new Request("http://localhost/"));
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("mini home");
    await server.close();
    expect(fake.shutdownCalled).toBe(true);
  }, 60_000);

  it("defaults the port to 8080", async () => {
    const fake = installFakeDeno();
    const server = await startDenoServer(await copyMiniApp());
    expect(fake.options?.port).toBe(8080);
    expect(server.port).toBe(8080);
    await server.close();
  }, 60_000);

  it("fails explicitly when the Deno global is missing", async () => {
    await expect(startDenoServer("/nowhere")).rejects.toThrow(
      "@kamski-js/frontend/deno must run on the Deno runtime",
    );
  });
});
