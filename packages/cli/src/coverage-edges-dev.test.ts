import { mkdtemp } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { toRequest } from "./dev/dev-http-helpers.ts";
import { produceResponse, recordedEntry } from "./dev/dev-http-state.ts";
import { createRequestHandler } from "./dev/dev-http.ts";
import { refreshFallbackPlugin } from "./dev/dev-refresh.ts";
import { errorResponse, outcomeToResponse } from "./dev/dev-render.ts";
import { devAssetsResponse, devGeneratedAndPublicResponse } from "./dev/dev-static.ts";
import { fakeDevContext, fakeModule } from "./dev.test-helpers.ts";
import { appWith } from "./fixture.test-helpers.ts";

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kamski-dev-edges-"));
}

function fakeState(overrides: Record<string, unknown> = {}) {
  const module = fakeModule(overrides.module as never);
  return {
    buildModule: module,
    config: resolveConfig(overrides.config as never),
    feeds: new Map(),
    hasError: overrides.hasError ?? false,
    hasNotfound: false,
    module,
    pages: overrides.pages ?? null,
    stylesheets: [],
  } as never;
}

function fakeStream(): Duplex {
  return new Duplex({
    read() {},
    write(_chunk: Buffer, _encoding: string, callback: () => void) {
      callback();
    },
  });
}

function fakeRequest(method: string, url: string): IncomingMessage {
  return Object.assign(fakeStream(), { headers: {}, method, url }) as unknown as IncomingMessage;
}

interface FakeResponse {
  chunks: string[];
  emit(event: string): boolean;
  end(chunk?: Buffer): void;
  headersSent: boolean;
  on(event: string, handler: () => void): void;
  status: number;
  writableEnded: boolean;
  write(chunk: Buffer): void;
  writeHead(status: number): void;
}

function fakeResponse(headersSent = false): FakeResponse {
  const chunks: string[] = [];
  const stream = fakeStream();
  const response: FakeResponse = {
    chunks,
    emit(event: string) {
      return stream.emit(event);
    },
    end(chunk?: Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.from(chunk as Uint8Array).toString());
      }
      response.writableEnded = true;
      stream.emit("finish");
    },
    headersSent,
    on(event: string, handler: () => void) {
      stream.on(event, handler);
    },
    status: 0,
    writableEnded: false,
    write(chunk: Buffer) {
      chunks.push(Buffer.from(chunk as Uint8Array).toString());
    },
    writeHead(status: number) {
      response.status = status;
      response.headersSent = true;
    },
  };
  return response;
}

async function settle(): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 30);
  });
}

describe("dev http edge branches", () => {
  it("defaults request host, method, and url past undefined headers", async () => {
    const req = { headers: { "x-a": undefined, "x-b": ["1", "2"] } } as unknown as IncomingMessage;
    const request = await toRequest(req);
    expect(request.method).toBe("GET");
    expect(request.url).toBe("http://localhost/");
    expect(request.headers.get("x-b")).toBe("1, 2");
  });

  it("records only the first render error and lists declared pages", async () => {
    const root = await tempRoot();
    const state = fakeState({
      module: {
        pageDeclarations: { "/": { render: "static" } },
        renderRoute: async () => {
          throw new Error("first");
        },
        renderRuntimeRoute: async () => {
          throw new Error("second");
        },
      },
    });
    const recorded = { cookies: [], error: undefined, hasError: false };
    const entry = recordedEntry(state, recorded);
    await expect(entry.renderRoute("/", "/", {}, resolveConfig())).rejects.toThrow("first");
    await expect(
      entry.renderRuntimeRoute("/", "/", {}, new Request("http://x/"), resolveConfig()),
    ).rejects.toThrow("second");
    expect((recorded.error as unknown as Error).message).toBe("first");
    const response = await produceResponse(
      fakeDevContext(root),
      fakeState({ module: { pageDeclarations: { "/": { render: "static" } } } }),
      new Request("http://localhost/"),
      "/",
      { cookies: [], error: undefined, hasError: false },
    );
    expect(response.status).toBeGreaterThan(0);
  });

  it("serves module files to HEAD and vite middleware finishes", async () => {
    const root = await appWith({
      ".kamski/internal/client-entries/page-home.ts": "export const x = 1;\n",
      "routes/index.tsx": "export default function Home() { return null; }\n",
    });
    const workDir = join(root, ".kamski");
    const calls: string[] = [];
    const vite = {
      middlewares: (_req: unknown, res: ServerResponse) => {
        calls.push("middleware");
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("vite");
      },
      transformRequest: async () => null,
    };
    const ctx = fakeDevContext(root, {
      status: { state: fakeState() },
      vite: vite as never,
      workDir,
    });
    const handler = createRequestHandler(ctx);
    const run = async (method: string, url: string) => {
      const res = fakeResponse();
      handler(fakeRequest(method, url), res as unknown as ServerResponse);
      await settle();
      return res;
    };
    const head = await run("HEAD", "/assets/pages/home.js");
    expect(head.status).toBe(200);
    expect(head.chunks.join("")).toBe("");
    const viteRes = await run("GET", "/routes/index.tsx");
    expect(calls).toEqual(["middleware"]);
    expect(viteRes.chunks.join("")).toBe("vite");
  });
});

describe("dev http edge branches 2", () => {
  it("rethrows vite transform errors for existing files and ends sent responses", async () => {
    const root = await appWith({
      "routes/index.tsx": "export default function Home() { return null; }\n",
    });
    const vite = {
      middlewares: () => {},
      transformRequest: async () => {
        throw new Error("transform boom");
      },
    };
    const ctx = fakeDevContext(root, {
      status: { state: fakeState() },
      vite: vite as never,
    });
    const handler = createRequestHandler(ctx);
    const res = fakeResponse(true);
    handler(fakeRequest("GET", "/routes/index.tsx"), res as unknown as ServerResponse);
    await settle();
    const ended = res.writableEnded;
    expect(ended).toBe(true);
  });

  it("answers broken state without an accept header", async () => {
    const root = await tempRoot();
    const ctx = fakeDevContext(root, {
      status: {
        state: fakeState({
          module: {
            executeBackend: async () => {
              throw new Error("backend boom");
            },
          },
        }),
      },
    });
    const handler = createRequestHandler(ctx);
    const res = fakeResponse();
    const { chunks } = res;
    handler(fakeRequest("GET", "/live"), res as unknown as ServerResponse);
    await settle();
    expect(chunks.join("")).toContain("backend boom");
  });
});

describe("dev render and static edge branches", () => {
  it("injects scripts into html without a body and renders error pages", async () => {
    const state = fakeState({
      hasError: true,
      module: {
        renderRoute: async () => ({
          page: { bodyHtml: "<p>custom error</p>", islands: [] },
          title: "Error",
        }),
      },
    });
    const outcome = await outcomeToResponse({
      loaderSrc: "/assets/client.js",
      outcome: { page: { bodyHtml: "<p>hi</p>", islands: [] }, title: "T" },
      state,
    });
    expect(await outcome?.text()).toContain("/__kamski/reload");
    const custom = await errorResponse({
      accept: "text/html",
      error: "string boom",
      loaderSrc: "/assets/client.js",
      pathname: "/live",
      state,
    });
    expect(await custom.text()).toContain("custom error");
    const plain = await errorResponse({
      accept: "application/json",
      error: new Error("plain boom"),
      loaderSrc: "/assets/client.js",
      pathname: "/live",
      state: fakeState(),
    });
    expect(await plain.text()).toContain("plain boom");
    const html = await errorResponse({
      accept: "text/html",
      error: new Error("html boom"),
      loaderSrc: "/assets/client.js",
      pathname: "/live",
      state: fakeState(),
    });
    expect(await html.text()).toContain("html boom");
  });

  it("serves openapi and sitemap documents and rejects asset traversal", async () => {
    const root = await appWith({ "public/_headers": "/x\n  x-a: b\n" });
    const state = fakeState({
      config: { site: "https://example.com" },
      module: {
        openApiDocument: { openapi: "3.1.0" },
        pageDeclarations: { "/": { render: "server", sitemap: true } },
      },
    });
    const ctx = fakeDevContext(root, {
      config: resolveConfig({ site: "https://example.com" }),
      status: { state },
    });
    expect((await devAssetsResponse(ctx, "/assets/", "GET"))?.status).toBe(404);
    expect((await devAssetsResponse(ctx, "/assets/../secret", "GET"))?.status).toBe(404);
    const openapi = await devGeneratedAndPublicResponse(ctx, "/openapi.json");
    expect(await openapi?.text()).toContain("3.1.0");
    const nested = await devGeneratedAndPublicResponse(ctx, "/api/openapi.json");
    expect(nested?.status).toBe(200);
    const sitemap = await devGeneratedAndPublicResponse(ctx, "/sitemap.xml");
    expect(await sitemap?.text()).toContain("https://example.com/");
    const noDoc = fakeDevContext(root, {
      status: { state: fakeState({ module: { openApiDocument: undefined } }) },
    });
    expect(await devGeneratedAndPublicResponse(noDoc, "/openapi.json")).toBeNull();
    expect(await devGeneratedAndPublicResponse(ctx, "/_headers")).toBeNull();
  });

  it("accepts boolean refresh plugin options", () => {
    const plugin = refreshFallbackPlugin();
    const transform = plugin.transform as unknown as (
      code: string,
      id: string,
      options?: boolean,
    ) => unknown;
    expect(transform("export function App() { return null; }", "/app/App.tsx", true)).toBeNull();
    expect(
      transform("export function App() { return null; }", "/app/App.tsx", false),
    ).not.toBeNull();
  });
});
