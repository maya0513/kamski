import { cp, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";
import { devTestState } from "../src/dev/dev-test-state.ts";

const here = import.meta.dirname;
const miniNested = join(here, "fixtures", "mini-nested");
const miniFull = join(here, "fixtures", "mini-full");

async function copyFixture(src: string): Promise<string> {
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
    server = await startDevServer(await copyFixture(miniNested), { port: 0 });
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
    expect(html).toContain("<h1>nested home</h1>");
    expect(html).toContain('<meta name="description" content="nested home">');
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
  it("runs load for params that getStaticPaths does not enumerate", async () => {
    const res = await fetch(`${base}/blog/anything`);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("nested not found");
  });
  it("serves ssr pages on demand and unknown paths with the 404 page", async () => {
    const live = await fetch(`${base}/live`);
    expect(live.status).toBe(200);
    expect(await live.text()).toContain("<p>live</p>");
    const missing = await fetch(`${base}/nope`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("nested not found");
  });
  it("answers 404 for POST to a page instead of rendering it", async () => {
    const res = await fetch(`${base}/live`, { method: "POST" });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("nested not found");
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
    app = await copyFixture(miniNested);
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
    await writeFile(indexFile, original.replace("nested home", "nested edited"));
    const rebuilt = await until(async () => {
      const res = await fetch(`${base}/`);
      return (await res.text()).includes("nested edited");
    }, 30_000);
    expect(rebuilt).toBe(true);
    const notified = await until(() => received.includes("data: reload"), 10_000);
    expect(notified).toBe(true);
    controller.abort();
    await reading.catch(() => {});
    await writeFile(indexFile, original);
    const settled = await until(async () => {
      const res = await fetch(`${base}/`);
      return (await res.text()).includes("nested home");
    }, 30_000);
    expect(settled).toBe(true);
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
    const reloads = (): number => received.split("data: reload").length - 1;
    const state = devTestState(server),
      baseBroadcasts = state.broadcasts;
    const writeSource = async (content: string): Promise<void> => {
      const tmp = join(app, "index.write-tmp");
      await writeFile(tmp, content);
      await rename(tmp, indexFile);
    };
    const serves = async (text: string): Promise<boolean> => {
      const res = await fetch(`${base}/`);
      return (await res.text()).includes(text);
    };
    const settledCount = async (): Promise<number> => {
      const settled = await until(
        () => !state.building && !state.dirty && reloads() === state.broadcasts - baseBroadcasts,
        30_000,
      );
      expect(settled).toBe(true);
      return state.broadcasts;
    };
    const syncedCycle = async (content: string, text: string): Promise<void> => {
      const before = state.broadcasts;
      await writeSource(content);
      const synced = await until(
        async () => (await serves(text)) && state.broadcasts > before,
        30_000,
      );
      expect(synced).toBe(true);
      await settledCount();
    };
    try {
      await syncedCycle(original.replace("nested home", "nested probe"), "nested probe");
      await syncedCycle(original, "nested home");
      const beforePolls = state.polls,
        beforeBroadcasts = await settledCount();
      const quiet = await until(
        () => state.polls >= beforePolls + 5 && !state.building && !state.dirty,
        30_000,
      );
      expect(quiet).toBe(true);
      expect(state.broadcasts).toBe(beforeBroadcasts);
      expect(reloads()).toBe(beforeBroadcasts - baseBroadcasts);
      await syncedCycle(original.replace("nested home", "nested once"), "nested once");
      await syncedCycle(original, "nested home");
      expect(await settledCount()).toBe(beforeBroadcasts + 2);
    } finally {
      controller.abort();
      await reading.catch(() => {});
      await writeFile(indexFile, original);
    }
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
      return res.status === 200 && (await res.text()).includes("nested home");
    }, 30_000);
    expect(recovered).toBe(true);
  }, 90_000);
});

describe("dev server integrated app (endpoints + load + ctx)", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    server = await startDevServer(await copyFixture(miniFull), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves endpoints with ctx data and validates input", async () => {
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toEqual({ greeting: "hello from ctx", status: "ok" });
    const echo = await fetch(`${base}/api/echo`, {
      body: JSON.stringify({ text: "dev" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(echo.status).toBe(200);
    await expect(echo.json()).resolves.toEqual({ echo: "dev" });
    const bad = await fetch(`${base}/api/echo`, {
      body: JSON.stringify({}),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(bad.status).toBe(400);
    const head = await fetch(`${base}/api/health`, { method: "HEAD" });
    expect(head.status).toBe(404);
    expect(await head.text()).toBe("");
  });

  it("serves load-driven dynamic pages and load redirects", async () => {
    const home = await fetch(`${base}/`);
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("full home: hello from ctx");
    const user = await fetch(`${base}/users/7`);
    expect(user.status).toBe(200);
    expect(await user.text()).toContain("full user 7 name Ada");
    const missing = await fetch(`${base}/users/42`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("full not found");
    const old = await fetch(`${base}/old`, { redirect: "manual" });
    expect(old.status).toBe(302);
    expect(old.headers.get("location")).toBe("/");
    const hidden = await fetch(`${base}/hidden`);
    expect(hidden.status).toBe(404);
    expect(await hidden.text()).toContain("full not found");
  });
});
