import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev.ts";

const here = import.meta.dirname;
const miniV03 = join(here, "fixtures", "mini-v03");

async function copyFixture(src: string): Promise<string> {
  // Test/fixtures/<name> と同じ深さに置く：fixture の設定は相対パスで
  // フレームワークのソースを import するため、コピーもツリー内に要る。
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  if (await check()) {
    return true;
  }
  if (timeoutMs <= 0) {
    return false;
  }
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 250);
  });
  return until(check, timeoutMs - 250);
}

describe("dev server", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    server = await startDevServer(await copyFixture(miniV03), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("renders pages on demand with meta, island children and the reload script", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("<h1>v03 home</h1>");
    expect(html).toContain('<meta name="description" content="v03 home">');
    expect(html).toContain("<kamski-children><p>static child</p>");
    expect(html).toContain('data-kamski-island="Inner"');
    expect(html).toContain("/__kamski/reload");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toMatch(
      /<script type="module" src="\/@fs\/.*\.kamski\/entry-client\.tsx"><\/script>/u,
    );
    const trailed = await fetch(`${base}/blog/one/`);
    expect(trailed.status).toBe(200);
    expect(await trailed.text()).toContain("post one / first post");
  });
  it("renders dynamic routes for params that getStaticPaths does not enumerate", async () => {
    const res = await fetch(`${base}/blog/anything`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("post anything / no label");
  });
  it("executes api GET on request and refuses other methods and POST-only routes", async () => {
    const res = await fetch(`${base}/api/hello`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.text()).toBe('{"hello":"v03"}');
    const posted = await fetch(`${base}/api/hello`, { method: "POST" });
    expect(posted.status).toBe(404);
    const submit = await fetch(`${base}/api/submit`);
    expect(submit.status).toBe(404);
    expect(await submit.text()).toBe("not found");
  });
  it("answers prerender = false pages and unknown paths with the 404 page", async () => {
    const live = await fetch(`${base}/live`);
    expect(live.status).toBe(404);
    expect(await live.text()).toContain("v03 not found");
    const missing = await fetch(`${base}/nope`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("v03 not found");
  });
  it("builds every island asset, including plain .ts islands", async () => {
    const badge = await fetch(`${base}/assets/islands/Badge.js`);
    expect(badge.status).toBe(200);
    expect(badge.headers.get("content-type")).toContain("text/javascript");
  });

  it("serves public files and the built client assets", async () => {
    const robots = await fetch(`${base}/robots.txt`);
    expect(robots.status).toBe(200);
    expect(await robots.text()).toContain("User-agent: *");
    const loader = await fetch(`${base}/assets/client.js`);
    expect(loader.status).toBe(200);
    expect(loader.headers.get("content-type")).toContain("javascript");
    const island = await fetch(`${base}/assets/islands/Frame.js`);
    expect(island.status).toBe(200);
    const missing = await fetch(`${base}/assets/nope.js`);
    expect(missing.status).toBe(404);
  });
  it("does not serve public files under the assets prefix", async () => {
    const res = await fetch(`${base}/assets/robots.txt`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });
  it("rejects non-GET requests to the reload endpoint", async () => {
    const res = await fetch(`${base}/__kamski/reload`, { method: "POST" });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });
});

describe("dev server reloads", () => {
  let server: DevServer;
  let app = "";
  let base = "";
  beforeAll(async () => {
    app = await copyFixture(miniV03);
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves rebuilt content after a source change and notifies over SSE", async () => {
    const indexFile = join(app, "routes", "index.tsx");
    const original = await readFile(indexFile, "utf8");
    const controller = new AbortController();
    const sse = await fetch(`${base}/__kamski/reload`, { signal: controller.signal });
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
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
    await writeFile(indexFile, original.replace("v03 home", "v03 edited"));
    const rebuilt = await until(async () => {
      const res = await fetch(`${base}/`);
      return (await res.text()).includes("v03 edited");
    }, 30_000);
    expect(rebuilt).toBe(true);
    const notified = await until(() => received.includes("data: reload"), 10_000);
    expect(notified).toBe(true);
    controller.abort();
    await reading.catch(() => {});
    await writeFile(indexFile, original);
  }, 60_000);

  it("notifies only when sources change, exactly once per rebuild", async () => {
    const indexFile = join(app, "routes", "index.tsx");
    const original = await readFile(indexFile, "utf8");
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
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 900);
    });
    received = "";
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 1300);
    });
    expect(received).not.toContain("data: reload");
    await writeFile(indexFile, original.replace("v03 home", "v03 once"));
    const notified = await until(() => received.includes("data: reload"), 30_000);
    expect(notified).toBe(true);
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 1500);
    });
    expect(received.split("data: reload").length - 1).toBe(1);
    controller.abort();
    await reading.catch(() => {});
    await writeFile(indexFile, original);
  }, 90_000);

  it("answers 500 while the build is broken and recovers after a fix", async () => {
    const indexFile = join(app, "routes", "index.tsx");
    const original = await readFile(indexFile, "utf8");
    await writeFile(indexFile, "export default function Home() { return <p>broken; }\n");
    const failed = await until(async () => {
      const res = await fetch(`${base}/`);
      return res.status === 500 && (await res.text()).includes("build failed");
    }, 30_000);
    expect(failed).toBe(true);
    await writeFile(indexFile, original);
    const recovered = await until(async () => {
      const res = await fetch(`${base}/`);
      return res.status === 200 && (await res.text()).includes("v03 home");
    }, 30_000);
    expect(recovered).toBe(true);
  }, 90_000);
});
