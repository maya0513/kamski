import { readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startDevServer } from "../src/dev/dev.ts";
import { copyFixture, until } from "./fixture-helpers.ts";

describe("dev server content types", () => {
  it("serves public files with the content type for their extension", async () => {
    const app = await copyFixture("mini-nested");
    await rm(join(app, "routes", "_404.tsx"));
    const files: [string, string][] = [
      ["style.css", "text/css; charset=utf-8"],
      ["page.html", "text/html; charset=utf-8"],
      ["favicon.ico", "image/x-icon"],
      ["photo.jpg", "image/jpeg"],
      ["photo2.jpeg", "image/jpeg"],
      ["script.js", "text/javascript; charset=utf-8"],
      ["data.json", "application/json"],
      ["notes.md", "text/plain; charset=utf-8"],
      ["img.png", "image/png"],
      ["icon.svg", "image/svg+xml"],
      ["plain.txt", "text/plain; charset=utf-8"],
    ];
    await Promise.all(
      files.map(async ([name]) => {
        await writeFile(join(app, "public", name), "x");
      }),
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      await Promise.all(
        files.map(async ([name, type]) => {
          const res = await fetch(`http://127.0.0.1:${server.port}/${name}`);
          expect(res.status).toBe(200);
          expect(res.headers.get("content-type")).toBe(type);
        }),
      );
      const missing = await fetch(`http://127.0.0.1:${server.port}/missing.txt`);
      expect(missing.status).toBe(404);
      expect(missing.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(await missing.text()).toBe("not found");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("ignores files in islands/ that are not TypeScript modules", async () => {
    const app = await copyFixture("mini-nested");
    await writeFile(join(app, "islands", "notes.txt"), "not code\n");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("nested home");
    } finally {
      await server.close();
    }
  }, 60_000);
});

describe("dev server island assets", () => {
  it("stops serving the asset of a deleted island", async () => {
    const app = await copyFixture("mini-nested");
    const islandFile = join(app, "islands", "Temp.tsx");
    await writeFile(
      islandFile,
      'import { h } from "preact";\n' +
        'import { defineIsland } from "@kamski-js/frontend";\n' +
        'function Temp() { return h("span", null, "temp"); }\n' +
        'export default defineIsland(Temp, { trigger: "load" });\n',
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const before = await fetch(`http://127.0.0.1:${server.port}/assets/islands/Temp.js`);
      expect(before.status).toBe(200);
      await rm(islandFile);
      const gone = await until(async () => {
        const res = await fetch(`http://127.0.0.1:${server.port}/assets/islands/Temp.js`);
        return res.status === 404;
      }, 30_000);
      expect(gone).toBe(true);
    } finally {
      await server.close();
    }
  }, 90_000);

  it("reports an unresolvable @kamski-js/frontend-extra import with its name", async () => {
    const app = await copyFixture("mini-nested");
    await writeFile(
      join(app, "routes", "extra.tsx"),
      'import "@kamski-js/frontend-extra";\nexport default function Extra() { return <p>extra</p>; }\n',
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/extra`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain('failed to resolve import "@kamski-js/frontend-extra"');
    } finally {
      await server.close();
    }
  }, 60_000);

  it("does not let the kamski alias swallow names that only end with the package name", async () => {
    const app = await copyFixture("mini-nested");
    await writeFile(
      join(app, "routes", "x.tsx"),
      'import "x@kamski-js/frontend";\nexport default function X() { return <p>x</p>; }\n',
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/x`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain('failed to resolve import "x@kamski-js/frontend"');
    } finally {
      await server.close();
    }
  }, 60_000);
});

describe("dev server build outputs", () => {
  it("emits island entries and a shared chunk under their designed names", async () => {
    const app = await copyFixture("mini-two-islands");
    const server = await startDevServer(app, { port: 0 });
    try {
      const assets = await readdir(join(app, ".kamski", "internal", "dev-assets"));
      expect(assets).toContain("client.js");
      expect(assets.some((name) => /^shared-.+\.js$/u.test(name))).toBe(true);
      const islands = await readdir(join(app, ".kamski", "internal", "dev-assets", "islands"));
      expect(islands).toEqual(["Counter.js", "Plain.js"]);
    } finally {
      await server.close();
    }
  }, 90_000);
});

describe("dev server binding", () => {
  it("binds to the IPv4 loopback only", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const v4 = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(v4.status).toBe(200);
      await expect(fetch(`http://[::1]:${server.port}/`)).rejects.toThrow();
    } finally {
      await server.close();
    }
  }, 60_000);
});

describe("dev server rebuild queueing", () => {
  it("stops rebuilding after queued edits are applied", async () => {
    const app = await copyFixture("mini-nested");
    await writeFile(
      join(app, "islands", "Slow.ts"),
      'import { h } from "preact";\n' +
        'import { defineIsland } from "@kamski-js/frontend";\n' +
        "await new Promise((resolvePromise) => { setTimeout(resolvePromise, 2000); });\n" +
        'function Slow() { return h("span", null, "slow"); }\n' +
        'export default defineIsland(Slow, { trigger: "load" });\n',
    );
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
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
    const state = server.stats,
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
        60_000,
      );
      expect(settled).toBe(true);
      return state.broadcasts;
    };
    const syncedCycle = async (content: string, text: string): Promise<void> => {
      const before = state.broadcasts;
      await writeSource(content);
      const synced = await until(
        async () => (await serves(text)) && state.broadcasts > before,
        60_000,
      );
      expect(synced).toBe(true);
      await settledCount();
    };
    try {
      const buildsBefore = state.builds;
      await writeSource(original.replace("nested home", "queued one"));
      const building = await until(() => state.builds > buildsBefore, 30_000);
      expect(building).toBe(true);
      await writeSource(original.replace("nested home", "queued two"));
      const applied = await until(
        async () => (await serves("queued two")) && reloads() >= 1,
        60_000,
      );
      expect(applied).toBe(true);
      await syncedCycle(original, "nested home");
      const settled = await settledCount();
      await syncedCycle(original.replace("nested home", "queued probe"), "queued probe");
      expect(await settledCount()).toBe(settled + 1);
    } finally {
      controller.abort();
      await reading.catch(() => {});
      await writeFile(indexFile, original);
      await server.close();
    }
  }, 120_000);
});

describe("dev server v0.4 fixture", () => {
  it("serves markdown pages and named slots like the build does", async () => {
    const app = await copyFixture("mini-markdown");
    const server = await startDevServer(app, { port: 0 });
    try {
      const guide = await fetch(`http://127.0.0.1:${server.port}/guide`);
      expect(guide.status).toBe(200);
      const guideHtml = await guide.text();
      expect(guideHtml).toContain("<title>markdown guide</title>");
      expect(guideHtml).toContain("<h1>Guide</h1>");
      expect(guideHtml).toContain("<footer>by maya</footer>");
      const home = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(home.status).toBe(200);
      const homeHtml = await home.text();
      expect(homeHtml).toContain("<header><span>markdown header slot</span></header>");
      const types = await readFile(join(app, ".kamski", "types.d.ts"), "utf8");
      expect(types).toContain('"/blog/[slug]": { "slug": string };');
      expect(types).not.toContain("ApiPath");
      const routePathLine = types
        .split("\n")
        .find((line) => line.includes("export type RoutePath"));
      expect(routePathLine).toContain('"/guide"');
      expect(routePathLine).not.toContain("/api/hello");
    } finally {
      await server.close();
    }
  }, 60_000);
});

describe("dev server trigger none islands and user _headers rules", () => {
  it("serves hydrated island assets and applies public/_headers rules in dev", async () => {
    const app = await copyFixture("mini-none-island");
    const server = await startDevServer(app, { port: 0 });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const home = await fetch(`${base}/`);
      expect(home.status).toBe(200);
      const html = await home.text();
      expect(html).toContain("printed note");
      expect(html).toContain('data-kamski-island="Counter"');
      expect(html).not.toContain("StaticNote");
      const islands = await readdir(join(app, ".kamski", "internal", "dev-assets", "islands"));
      expect(islands).toEqual(["Counter.js"]);
      const counter = await fetch(`${base}/assets/islands/Counter.js`);
      expect(counter.status).toBe(200);
      expect(counter.headers.get("x-asset")).toBe("yes");
      const staticNote = await fetch(`${base}/assets/islands/StaticNote.js`);
      expect(staticNote.status).toBe(404);
      const style = await fetch(`${base}/style.css`);
      expect(style.status).toBe(200);
      expect(style.headers.get("cache-control")).toBe("public, max-age=3600");
      expect(style.headers.get("referrer-policy")).toBe("same-origin");
      const guide = await fetch(`${base}/guide`);
      expect(guide.status).toBe(200);
      expect(guide.headers.get("x-static-page")).toBe("yes");
      expect(guide.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(guide.headers.get("content-security-policy")).toContain("default-src 'self'");
      const headersFile = await fetch(`${base}/_headers`);
      expect(headersFile.status).toBe(404);
    } finally {
      await server.close();
    }
  }, 90_000);
});
