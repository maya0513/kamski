import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { h } from "preact";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createBunHandler, startBunServer, type BunApp } from "../src/server/bun.ts";
import { resolveConfig } from "../src/config.ts";
import { renderPage } from "../src/render/render.ts";
import type { RuntimeEntry } from "../src/routing/runtime.ts";

const here = import.meta.dirname;
const globals = globalThis as Record<string, unknown>;

interface FakeBun {
  served: { fetch(request: Request): Promise<Response>; hostname: string; port: number } | null;
  stopped: boolean;
  api: {
    file(path: string): { exists(): Promise<boolean>; arrayBuffer(): Promise<ArrayBuffer> };
    serve(options: {
      fetch(request: Request): Promise<Response>;
      hostname: string;
      port: number;
    }): { port: number; stop(): void };
  };
}

function installFakeBun(): FakeBun {
  const fake: FakeBun = {
    api: {
      file: (path) => ({
        arrayBuffer: async () => {
          const body = await readFile(path);
          return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
        },
        exists: async () => {
          await Promise.resolve();
          return existsSync(path);
        },
      }),
      serve: (options) => {
        fake.served = options;
        return {
          port: options.port,
          stop: (): void => {
            fake.stopped = true;
          },
        };
      },
    },
    served: null,
    stopped: false,
  };
  globals.Bun = fake.api;
  return fake;
}

afterEach(() => {
  delete globals.Bun;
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
  const dir = await mkdtemp(join(here, ".tmp-bun-"));
  await writeFile(join(dir, "index.html"), "static home");
  await writeFile(join(dir, "style.css"), "body { color: red; }");
  await writeFile(join(dir, "about.html"), "about page");
  await mkdir(join(dir, "docs"), { recursive: true });
  await writeFile(join(dir, "docs", "index.html"), "docs page");
  return dir;
}

function fakeApp(staticDir: string, entry: RuntimeEntry = fakeEntry()): BunApp {
  return {
    config: resolveConfig({ title: "bun test" }),
    entry,
    hasError: false,
    hasNotfound: true,
    pages: ["/live"],
    staticDir,
  };
}

describe("createBunHandler", () => {
  it("serves static files through Bun.file and falls through to the runtime", async () => {
    installFakeBun();
    const handler = createBunHandler(fakeApp(await makeStaticDir()));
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
    expect(await posted.text()).toBe("posted");
    const missing = await handler(new Request("http://localhost/unknown"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("nf-body");
  });

  it("passes entry hooks through to the runtime handler", async () => {
    installFakeBun();
    const handler = createBunHandler(fakeApp(await makeStaticDir(), fakeEntry({ hooks: {} })));
    const live = await handler(new Request("http://localhost/live"));
    expect(live.status).toBe(200);
  });

  it("fails explicitly when the Bun global is missing", () => {
    expect(() => createBunHandler(fakeApp("/nowhere"))).toThrow(
      "@kamski-js/frontend/bun must run on the Bun runtime (global Bun not found)",
    );
  });
});

async function copyMiniApp(): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-bun-app-"));
  const app = join(dir, "app");
  await cp(join(here, "fixtures", "mini"), app, { recursive: true });
  return app;
}

async function copyFixtureApp(name: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-bun-app-"));
  const app = join(dir, "app");
  await cp(join(here, "fixtures", name), app, { recursive: true });
  return app;
}

describe("startBunServer", () => {
  it("builds the app and serves it through Bun.serve", async () => {
    const fake = installFakeBun();
    const server = await startBunServer(await copyMiniApp(), { port: 0 });
    expect(server.port).toBe(0);
    expect(fake.served?.hostname).toBe("127.0.0.1");
    const { served } = fake;
    if (served === null) {
      throw new Error("serve was not called");
    }
    const home = await served.fetch(new Request("http://localhost/"));
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("mini home");
    await server.close();
    expect(fake.stopped).toBe(true);
  }, 60_000);

  it("serves the custom error and notfound pages of the built app", async () => {
    const fake = installFakeBun();
    const server = await startBunServer(await copyFixtureApp("mini-throw"), { port: 0 });
    const { served } = fake;
    if (served === null) {
      throw new Error("serve was not called");
    }
    const failure = await served.fetch(new Request("http://localhost/"));
    expect(failure.status).toBe(500);
    expect(await failure.text()).toContain("mini-throw custom 500");
    const missing = await served.fetch(new Request("http://localhost/nope"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("mini-throw custom 404");
    await server.close();
  }, 60_000);

  it("defaults the port to 8080", async () => {
    const fake = installFakeBun();
    const server = await startBunServer(await copyMiniApp());
    expect(fake.served?.port).toBe(8080);
    expect(server.port).toBe(8080);
    await server.close();
  }, 60_000);

  it("fails explicitly when the Bun global is missing", async () => {
    await expect(startBunServer("/nowhere")).rejects.toThrow(
      "@kamski-js/frontend/bun must run on the Bun runtime",
    );
  });
});
