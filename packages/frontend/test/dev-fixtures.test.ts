import { cp, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";

const here = import.meta.dirname;

async function copyFixture(name: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(join(here, "fixtures", name), app, { recursive: true });
  return app;
}

async function withDevServer(
  app: string,
  run: (server: DevServer) => Promise<void>,
): Promise<void> {
  const server = await startDevServer(app, { port: 0 });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

describe("dev server fixture apps", () => {
  it("serves a feed while ignoring stray non-TypeScript files in the feeds directory", async () => {
    const app = await copyFixture("mini-feeds-stray");
    await withDevServer(app, async (server) => {
      const res = await fetch(`http://127.0.0.1:${server.port}/blog.xml`);
      expect(res.status).toBe(200);
      const xml = await res.text();
      expect(xml).toContain("stray blog");
      expect(xml).toContain("first post");
    });
  }, 60_000);

  it("installs client navigation in the loader entry when enabled", async () => {
    const app = await copyFixture("mini-nav");
    await withDevServer(app, async () => {
      const entry = await readFile(join(app, ".kamski", "entry-client.tsx"), "utf8");
      expect(entry).toContain("installClientNavigation");
    });
  }, 60_000);

  it("answers a throwing route with the app's custom error page", async () => {
    const app = await copyFixture("mini-throw");
    await withDevServer(app, async (server) => {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("mini-throw custom 500");
    });
  }, 60_000);

  it("answers a throwing middleware with the app's custom error page", async () => {
    const app = await copyFixture("mini-throw-middleware");
    await withDevServer(app, async (server) => {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("mini-throw-middleware custom 500");
    });
  }, 60_000);

  it("keeps client navigation out of the loader entry when it is not enabled", async () => {
    const app = await copyFixture("mini-throw");
    await withDevServer(app, async () => {
      const entry = await readFile(join(app, ".kamski", "entry-client.tsx"), "utf8");
      expect(entry).not.toContain("installClientNavigation");
    });
  }, 60_000);
});
