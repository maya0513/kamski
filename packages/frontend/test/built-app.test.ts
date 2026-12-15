import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { requestClientIp } from "@kamski-js/core/internal";
import { resolveConfig } from "../src/config.ts";
import {
  buildManifestPath,
  readBuildManifest,
  writeBuildManifest,
} from "../src/server/build-manifest.ts";
import { buildRuntimeApp } from "../src/server/built-app.ts";
import { createWorker } from "../src/server/cloudflare.ts";
import { loadBuiltApp } from "../src/server/load-built-app.ts";
import { startServer } from "../src/server/node.ts";
import { createStaticResolver, readFileOrNull } from "../src/server/static-files.ts";
import { fakeEntry, rendered } from "./runtime-helpers.ts";

async function builtAppRoot(trustedClientIpHeader?: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-built-"));
  await writeBuildManifest(root, {
    config: resolveConfig({ title: "built", trustedClientIpHeader }),
    feedPaths: [],
    hasError: false,
    hasNotfound: false,
    pages: ["/live"],
    staticHeaderRules: [
      { detach: [], headers: [["Cache-Control", "public, max-age=3600"]], pattern: "/hello.txt" },
      { detach: ["X-Frame-Options"], headers: [["X-Static-Page", "yes"]], pattern: "/*.html" },
    ],
  });
  const serverDir = join(root, ".kamski", "internal", "server");
  await mkdir(serverDir, { recursive: true });
  await mkdir(join(root, "dist"), { recursive: true });
  await writeFile(join(root, "dist", "hello.txt"), "static hello");
  await writeFile(join(root, "dist", "guide.html"), "<p>guide</p>");
  await writeFile(
    join(serverDir, "entry-server.js"),
    [
      "export const pageDeclarations = { '/live': { render: 'server' } };",
      "export const layoutDeclarations = {};",
      "export const endpointList = [];",
      "export const features = { endpointCount: 0, hasLoad: true };",
      "export const middleware = null;",
      "export const hooks = null;",
      "export const openApiDocument = null;",
      "export const islandTriggers = {};",
      "export async function renderAll() { return []; }",
      "export async function renderRoute() { return { skipped: true }; }",
      "export async function renderRuntimeRoute() {",
      "  return { title: 'live', meta: undefined, page: { bodyHtml: '<main>live</main>', islands: [] } };",
      "}",
      "export async function executeBackend(request) {",
      "  if (!new URL(request.url).pathname.startsWith('/api/')) return null;",
      "  const registry = globalThis[Symbol.for('kamski.clientIp')];",
      "  const ip = registry?.get(request);",
      "  return new Response(ip ?? 'none');",
      "}",
      "export async function renderFeeds() { return []; }",
      "export async function enumerateStaticPaths() { return {}; }",
      "",
    ].join("\n"),
  );
  return root;
}

describe("built app loading", () => {
  it("writes and reads the build manifest", async () => {
    const root = await builtAppRoot();
    const manifest = await readBuildManifest(root);
    expect(manifest.config.title).toBe("built");
    expect(manifest.pages).toEqual(["/live"]);
    expect(manifest.staticHeaderRules).toEqual([
      { detach: [], headers: [["Cache-Control", "public, max-age=3600"]], pattern: "/hello.txt" },
      { detach: ["X-Frame-Options"], headers: [["X-Static-Page", "yes"]], pattern: "/*.html" },
    ]);
    expect(buildManifestPath(root)).toContain("build-manifest.json");
  });

  it("rejects missing, versioned, malformed, and invalid manifests", async () => {
    const empty = await mkdtemp(join(tmpdir(), "kamski-built-"));
    await expect(readBuildManifest(empty)).rejects.toThrow("missing or unreadable");
    const root = await mkdtemp(join(tmpdir(), "kamski-built-"));
    await mkdir(join(root, ".kamski", "internal"), { recursive: true });
    const manifestFile = buildManifestPath(root);
    await writeFile(manifestFile, JSON.stringify({ version: 3 }));
    await expect(readBuildManifest(root)).rejects.toThrow("unsupported version");
    await writeFile(
      manifestFile,
      JSON.stringify({
        config: {},
        feedPaths: "x",
        hasError: false,
        hasNotfound: false,
        pages: [],
        staticHeaderRules: [],
        version: 2,
      }),
    );
    await expect(readBuildManifest(root)).rejects.toThrow("malformed");
    const malformedRules: unknown[] = [
      "x",
      [null],
      [{ pattern: 1, headers: [], detach: [] }],
      [{ pattern: "/*", headers: "x", detach: [] }],
      [{ pattern: "/*", headers: [["X-Test"]], detach: [] }],
      [{ pattern: "/*", headers: [["X-Test", 1]], detach: [] }],
      [{ pattern: "/*", headers: [], detach: [1] }],
    ];
    const checkMalformedRules = async (index: number): Promise<void> => {
      if (index >= malformedRules.length) {
        return;
      }
      await writeFile(
        manifestFile,
        JSON.stringify({
          config: {},
          feedPaths: [],
          hasError: false,
          hasNotfound: false,
          pages: [],
          staticHeaderRules: malformedRules[index],
          version: 2,
        }),
      );
      await expect(readBuildManifest(root)).rejects.toThrow("malformed");
      await checkMalformedRules(index + 1);
    };
    await checkMalformedRules(0);
    await writeFile(
      manifestFile,
      JSON.stringify({
        config: { maxBodyBytes: 0 },
        feedPaths: [],
        hasError: false,
        hasNotfound: false,
        pages: [],
        staticHeaderRules: [],
        version: 2,
      }),
    );
    await expect(readBuildManifest(root)).rejects.toThrow(
      "build-manifest.json config does not resolve",
    );
  });

  it("loads the entry and serves through startServer", async () => {
    const root = await builtAppRoot();
    const loaded = await loadBuiltApp(root);
    expect(loaded.pages).toEqual(["/live"]);
    const built = await buildRuntimeApp(root);
    expect(built.config.title).toBe("built");
    const server = await startServer(root, { port: 0 });
    try {
      const ip = await fetch(`http://127.0.0.1:${server.port}/api/ip`, {
        headers: { "x-forwarded-for": "203.0.113.7" },
      });
      expect(await ip.text()).toBe("127.0.0.1");
      const page = await fetch(`http://127.0.0.1:${server.port}/live`);
      expect(await page.text()).toContain("<main>live</main>");
      const statik = await fetch(`http://127.0.0.1:${server.port}/hello.txt`);
      expect(await statik.text()).toBe("static hello");
      expect(statik.headers.get("cache-control")).toBe("public, max-age=3600");
      expect(statik.headers.get("referrer-policy")).toBe("same-origin");
      const guide = await fetch(`http://127.0.0.1:${server.port}/guide`);
      expect(await guide.text()).toBe("<p>guide</p>");
      expect(guide.headers.get("x-static-page")).toBe("yes");
      expect(guide.headers.get("x-frame-options")).toBeNull();
      expect(guide.headers.get("content-security-policy")).toContain("default-src 'self'");
    } finally {
      await server.close();
    }
  });

  it("rejects a missing server bundle", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-built-"));
    await writeBuildManifest(root, {
      config: resolveConfig(),
      feedPaths: [],
      hasError: false,
      hasNotfound: false,
      pages: [],
      staticHeaderRules: [],
    });
    await expect(loadBuiltApp(root)).rejects.toThrow("entry-server.js is missing");
  });
});

function workerApp() {
  return {
    config: resolveConfig(),
    entry: fakeEntry({
      renderRuntimeRoute: async () => rendered("live title", "live-body"),
    }),
    hasError: false,
    hasNotfound: false,
    pages: ["/live"],
  };
}

describe("createWorker", () => {
  it("serves pages without assets and binds env", async () => {
    let bound: unknown;
    const app = workerApp();
    const entry = app.entry as typeof app.entry & { bindEnv?(env: unknown): void };
    entry.bindEnv = (env) => {
      bound = env;
    };
    const worker = createWorker(app);
    const response = await worker.fetch(new Request("http://localhost/live"), {});
    expect(await response.text()).toContain("live-body");
    expect(bound).toEqual({});
  });

  it("serves assets, caches misses, and skips header files", async () => {
    const calls: string[] = [];
    const assets = {
      fetch: async (request: Request): Promise<Response> => {
        const { pathname } = new URL(request.url);
        calls.push(pathname);
        return pathname === "/hello.txt"
          ? new Response("asset hello", { headers: { "content-type": "text/plain" } })
          : new Response("missing", { status: 404 });
      },
    };
    const worker = createWorker(workerApp());
    const hit = await worker.fetch(new Request("http://localhost/hello.txt"), {
      ASSETS: assets,
    });
    expect(await hit.text()).toBe("asset hello");
    expect(hit.headers.get("x-content-type-options")).toBe("nosniff");
    const miss = await worker.fetch(new Request("http://localhost/nope"), { ASSETS: assets });
    expect(miss.status).toBe(404);
    const callsAfterMiss = calls.length;
    const again = await worker.fetch(new Request("http://localhost/nope"), { ASSETS: assets });
    expect(again.status).toBe(404);
    expect(calls.length).toBe(callsAfterMiss);
    const headersFile = await worker.fetch(new Request("http://localhost/_headers"), {
      ASSETS: assets,
    });
    expect(headersFile.status).toBe(404);
    expect(calls.length).toBe(callsAfterMiss);
  });
});

describe("createWorker user header rules", () => {
  it("applies rules to clean URLs through the asset path", async () => {
    const worker = createWorker({
      ...workerApp(),
      staticHeaderRules: [
        { detach: [], headers: [["X-Static-Page", "yes"]], pattern: "/*.html" },
        { detach: ["X-Frame-Options"], headers: [], pattern: "/guide" },
      ],
    });
    const assets = {
      fetch: async (request: Request): Promise<Response> => {
        const { pathname } = new URL(request.url);
        return pathname === "/guide.html"
          ? new Response("<p>guide</p>", { headers: { "content-type": "text/html" } })
          : new Response("missing", { status: 404 });
      },
    };
    const guide = await worker.fetch(new Request("http://localhost/guide"), { ASSETS: assets });
    expect(guide.status).toBe(200);
    expect(guide.headers.get("x-static-page")).toBe("yes");
    expect(guide.headers.get("x-frame-options")).toBeNull();
    expect(guide.headers.get("content-security-policy")).toContain("default-src 'self'");
  });
});

describe("readFileOrNull", () => {
  it("reads files and answers null for missing ones", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-static-")),
      file = join(root, "a.txt");
    await writeFile(file, "hello");
    expect((await readFileOrNull(file))?.toString()).toBe("hello");
    expect(await readFileOrNull(join(root, "missing.txt"))).toBeNull();
  });
});

describe("worker negative cache and static types", () => {
  it("evicts old asset misses beyond the bound", async () => {
    const assets = {
      fetch: async (): Promise<Response> => new Response("missing", { status: 404 }),
    };
    const worker = createWorker({
      config: resolveConfig(),
      entry: fakeEntry(),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const responses = await Promise.all(
      Array.from({ length: 513 }, async (_, i) =>
        worker.fetch(new Request(`http://localhost/miss-${i}`), { ASSETS: assets }),
      ),
    );
    expect(responses.every((response) => response.status === 404)).toBe(true);
  });

  it("serves unknown extensions as octet-stream", async () => {
    const resolver = createStaticResolver("/dist", async () => new TextEncoder().encode("x"));
    const response = await resolver("/data.bin", new Request("http://localhost/data.bin"));
    expect(response?.headers.get("content-type")).toBe("application/octet-stream");
  });
});

describe("worker concurrent misses", () => {
  it("records a shared miss once", async () => {
    const assets = {
      fetch: async (): Promise<Response> => {
        await new Promise((resolvePromise) => {
          setTimeout(resolvePromise, 10);
        });
        return new Response("missing", { status: 404 });
      },
    };
    const worker = createWorker({
      config: resolveConfig(),
      entry: fakeEntry(),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const [a, b] = await Promise.all([
      worker.fetch(new Request("http://localhost/same-miss"), { ASSETS: assets }),
      worker.fetch(new Request("http://localhost/same-miss"), { ASSETS: assets }),
    ]);
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
  });
});

describe("trusted client ip header", () => {
  it("attaches the declared header value in the worker and ignores it without the declaration", async () => {
    const seen: (string | undefined)[] = [];
    const entry = fakeEntry({
      executeBackend: async (request: Request): Promise<Response> => {
        seen.push(requestClientIp(request));
        return new Response("ok");
      },
    });
    const trusted = createWorker({
      config: resolveConfig({ trustedClientIpHeader: "cf-connecting-ip" }),
      entry,
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    await trusted.fetch(
      new Request("http://localhost/api/ping", {
        headers: { "cf-connecting-ip": "203.0.113.7" },
      }),
      {},
    );
    await trusted.fetch(
      new Request("http://localhost/api/ping", {
        headers: { "cf-connecting-ip": "spoofed" },
      }),
      {},
    );
    await trusted.fetch(new Request("http://localhost/api/ping"), {});
    const undeclared = createWorker({
      config: resolveConfig(),
      entry,
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    await undeclared.fetch(
      new Request("http://localhost/api/ping", {
        headers: { "cf-connecting-ip": "203.0.113.7" },
      }),
      {},
    );
    expect(seen).toEqual(["203.0.113.7", undefined, undefined, undefined]);
  });

  it("reads the declared header through startServer config", async () => {
    const root = await builtAppRoot("x-forwarded-for"),
      server = await startServer(root, { port: 0 });
    try {
      const ip = await fetch(`http://127.0.0.1:${server.port}/api/ip`, {
        headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
      });
      expect(await ip.text()).toBe("203.0.113.7");
      const missing = await fetch(`http://127.0.0.1:${server.port}/api/ip`);
      expect(await missing.text()).toBe("none");
    } finally {
      await server.close();
    }
  });
});
