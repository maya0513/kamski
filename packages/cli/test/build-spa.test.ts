import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startServer, type RuntimeServer } from "@kamski-js/frontend/node";
import { buildApp } from "../src/build/build.ts";
import { clientPageSlug } from "@kamski-js/frontend/internal";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";
import { builtFixture, copyFixture, until } from "./fixture-helpers.ts";

describe("buildApp browser-rendered pages", () => {
  it("emits one chunk per client page and a loader carrying the route table", async () => {
    const app = await copyFixture("mini-spa");
    const result = await buildApp(app);
    expect(result.skipped).toContain("/app/items");
    expect(result.skipped).toContain("/app/items/[id]");
    expect(result.skipped).toContain("/status");
    expect(result.written).toContain(join("dist", "index.html"));
    expect(existsSync(join(app, "dist", "app"))).toBe(false);
    const pageChunks = await readdir(join(app, "dist", "assets", "pages"));
    expect(pageChunks).toHaveLength(2);
    expect(pageChunks.every((file) => file.endsWith(".js"))).toBe(true);
    const loader = await readFile(join(app, "dist", "assets", "client.js"), "utf8");
    const assets = await readdir(join(app, "dist", "assets"));
    const shared = await Promise.all(
      assets
        .filter((file) => file.startsWith("shared-") && file.endsWith(".js"))
        .map(async (file) => readFile(join(app, "dist", "assets", file), "utf8")),
    );
    const bundle = [loader, ...shared].join("\n");
    expect(bundle).toContain("/app/items/[id]");
    expect(bundle).toContain("/assets/pages/");
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("mini-spa home");
    expect(home).toContain("/assets/client.js");
  }, 60_000);

  it("rejects a server-only import inside a browser-rendered page", async () => {
    const app = await copyFixture("mini-spa");
    const pagePath = join(app, "routes", "app", "items", "index.tsx");
    const source = await readFile(pagePath, "utf8");
    await writeFile(
      pagePath,
      `import { readFileSync } from "node:fs";\n${source}\nvoid readFileSync;\n`,
    );
    await expect(buildApp(app)).rejects.toThrow("the browser bundle must not import");
  }, 60_000);

  it("rejects an endpoint import inside a browser-rendered page", async () => {
    const app = await copyFixture("mini-spa");
    const pagePath = join(app, "routes", "app", "items", "index.tsx");
    const source = await readFile(pagePath, "utf8");
    await writeFile(
      pagePath,
      `import itemsEndpoint from "../../../endpoints/items.ts";\n${source}\nvoid itemsEndpoint;\n`,
    );
    await expect(buildApp(app)).rejects.toThrow("endpoint declarations run on the server");
  }, 60_000);

  it("rejects a public file sitting on a browser-rendered page path", async () => {
    const app = await copyFixture("mini-spa");
    await mkdir(join(app, "public", "app"), { recursive: true });
    await writeFile(join(app, "public", "app", "items.html"), "<p>shadow</p>\n");
    await expect(buildApp(app)).rejects.toThrow(/public|collision|runtime/iu);
  }, 60_000);
});

describe("runtime server browser-rendered pages", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    const app = await builtFixture("mini-spa");
    server = await startServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves the shell with layout and client root on client page paths only", async () => {
    const list = await fetch(`${base}/app/items`);
    expect(list.status).toBe(200);
    const listHtml = await list.text();
    expect(listHtml).toContain("data-kamski-client-root");
    expect(listHtml).toContain("app shell");
    expect(listHtml).toContain("<title>Items</title>");
    expect(listHtml).toContain("/assets/client.js");
    expect(list.headers.get("content-security-policy")).toContain("script-src 'self' 'nonce-");
    const detail = await fetch(`${base}/app/items/lamp`);
    expect(detail.status).toBe(200);
    expect(await detail.text()).toContain("data-kamski-client-root");
    const missing = await fetch(`${base}/app/unknown`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("mini-spa not found");
  });

  it("keeps static and server pages on their own paths beside the shell", async () => {
    const home = await fetch(`${base}/`);
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("mini-spa home");
    const status = await fetch(`${base}/status`);
    expect(status.status).toBe(200);
    expect(await status.text()).toContain("2 items");
    const api = await fetch(`${base}/api/items`);
    expect(api.status).toBe(200);
    expect(await api.text()).toContain('"name":"Lamp"');
  });

  it("answers 404 for POST to a browser-rendered page", async () => {
    const res = await fetch(`${base}/app/items`, { method: "POST" });
    expect(res.status).toBe(404);
  });
});

describe("dev server browser-rendered pages", () => {
  let server: DevServer;
  let app = "";
  let base = "";
  beforeAll(async () => {
    app = await copyFixture("mini-spa");
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves the shell and the page chunk in dev", async () => {
    const shell = await fetch(`${base}/app/items/lamp`);
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain("data-kamski-client-root");
    const chunk = await fetch(`${base}/assets/pages/${clientPageSlug("/app/items")}.js`);
    expect(chunk.status).toBe(200);
    expect(chunk.headers.get("content-type")).toContain("text/javascript");
    const missing = await fetch(`${base}/app/unknown`);
    expect(missing.status).toBe(404);
  });

  it("broadcasts a full reload when a browser-rendered page file changes", async () => {
    const controller = new AbortController();
    const sse = await fetch(`${base}/__kamski/reload`, { signal: controller.signal });
    if (sse.body === null) {
      throw new Error("SSE body missing");
    }
    const reader = sse.body.getReader();
    const decoder = new TextDecoder();
    let received = "";
    const reading = (async () => {
      const step = async (): Promise<void> => {
        const { done, value } = await reader.read();
        if (done) {
          return;
        }
        received += decoder.decode(value);
        await step();
      };
      await step();
    })();
    try {
      const pagePath = join(app, "routes", "app", "items", "index.tsx");
      const source = await readFile(pagePath, "utf8");
      await writeFile(pagePath, source.replace("loading items", "loading things"));
      const notified = await until(() => received.includes("data: reload"), 30_000);
      expect(notified).toBe(true);
    } finally {
      controller.abort();
      await reading.catch(() => {});
    }
  }, 90_000);
});
