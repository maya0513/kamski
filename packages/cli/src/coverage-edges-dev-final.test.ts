import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { buildPass } from "./dev/dev-build.ts";
import { createRequestHandler } from "./dev/dev-http.ts";
import { errorResponse } from "./dev/dev-render.ts";
import { handleDevUpgrade } from "./dev/dev-upgrade.ts";
import { snapshotSources, watchChangeKind } from "./dev/dev-watch.ts";
import { createWatcherState } from "./dev/dev-watcher-state.ts";
import { attachWatcher, startDevServer } from "./dev/dev.ts";
import { fakeDevContext, fakeModule } from "./dev.test-helpers.ts";
import { appWith, copyFixture, until } from "./fixture.test-helpers.ts";

function fakeState(overrides: Record<string, unknown> = {}) {
  const module = fakeModule(overrides.module as never);
  return {
    buildModule: module,
    config: resolveConfig(),
    feeds: new Map(),
    hasError: overrides.hasError ?? false,
    hasNotfound: false,
    module,
    pages: null,
    stylesheets: [],
  } as never;
}

async function settle(ms = 30): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

describe("final dev edge branches", () => {
  it("broadcasts reloads when a notified build fails on routes/api", async () => {
    const root = await appWith({
      "package.json":
        '{"name":"api-app","private":true,"type":"module","imports":{"#kamski/*":"./.kamski/*.ts"}}\n',
      "routes/api/foo.ts": "export default function Foo() { return null; }\n",
      "routes/index.tsx": "export default function Home() { return null; }\n",
    });
    const writes: string[] = [];
    const ctx = fakeDevContext(root, {
      clients: new Set([{ write: (chunk: string) => writes.push(chunk) }]) as never,
    });
    await expect(buildPass(ctx, true)).rejects.toThrow("routes/api is no longer supported");
    expect(writes).toEqual(["data: reload\n\n"]);
    expect(ctx.stats.broadcasts).toBe(1);
  });

  it("resolves vite middleware through its next callback", async () => {
    const root = await appWith({
      "routes/index.tsx": "export default function Home() { return null; }\n",
    });
    const vite = {
      middlewares: (_req: unknown, _res: unknown, next: () => void) => {
        next();
      },
      transformRequest: async () => null,
    };
    const ctx = fakeDevContext(root, {
      status: { state: fakeState() },
      vite: vite as never,
    });
    const handler = createRequestHandler(ctx);
    const req = Object.assign(
      new Duplex({
        read() {},
        write(_c, _e, cb) {
          cb();
        },
      }),
      {
        headers: { accept: "text/html" },
        method: "GET",
        url: "/routes/index.tsx",
      },
    ) as unknown as IncomingMessage;
    const chunks: string[] = [];
    const res = {
      chunks,
      emit: () => true,
      end(chunk?: Buffer) {
        if (chunk !== undefined) {
          chunks.push(Buffer.from(chunk as Uint8Array).toString());
        }
      },
      headersSent: false,
      on: () => {},
      writableEnded: false,
      write(chunk: Buffer) {
        chunks.push(Buffer.from(chunk as Uint8Array).toString());
      },
      writeHead() {
        this.headersSent = true;
      },
    };
    handler(req, res as unknown as ServerResponse);
    await settle(80);
    expect(chunks.join("")).toContain("not found");
  });

  it("falls back when the custom error page itself throws", async () => {
    const state = fakeState({
      hasError: true,
      module: {
        renderRoute: async () => {
          throw new Error("error page boom");
        },
      },
    });
    const response = await errorResponse({
      accept: "text/html",
      error: new Error("original boom"),
      loaderSrc: "/assets/client.js",
      pathname: "/live",
      state,
    });
    expect(await response.text()).toContain("original boom");
  });
});

describe("final dev edge branches 2", () => {
  it("rejects unmasked socket frames and snapshots past hidden files", async () => {
    const root = await appWith({
      ".hidden.ts": "export {};\n",
      "lib/real.ts": "export {};\n",
      "test/helper.ts": "export {};\n",
    });
    const ctx = fakeDevContext(root);
    const snapshot = await snapshotSources(ctx);
    expect([...snapshot.keys()]).toEqual([join(root, "lib/real.ts")]);
    expect(watchChangeKind(ctx, "change", join(root, "test/helper.ts"))).toBeNull();
    expect(watchChangeKind(ctx, "change", join(root, ".hidden.ts"))).toBeNull();
    const missing = fakeDevContext(join(root, "missing-root"));
    expect((await snapshotSources(missing)).size).toBe(0);

    const messages: string[] = [];
    const state = fakeState({
      module: {
        executeSocket: async (_request: Request, transport: never) => {
          const socket = transport as {
            onMessage(handler: (text: string) => void): void;
          };
          socket.onMessage((text) => messages.push(text));
          return true;
        },
      },
    });
    const socket = new Duplex({
      read() {},
      write(_chunk: Buffer, _encoding: string, callback: () => void) {
        callback();
      },
    });
    await handleDevUpgrade({
      ctx: fakeDevContext(root, { status: { state } }),
      head: Buffer.concat([Buffer.from([0x81, 5]), Buffer.from("hello")]),
      req: {
        headers: { "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" },
        method: "GET",
        url: "/socket",
      } as unknown as IncomingMessage,
      socket,
    });
    await settle(10);
    expect(messages).toEqual([]);
  });

  it("classifies ignored changes and resyncs an unchanged watcher", async () => {
    const root = await appWith({
      "lib/real.ts": "export {};\n",
      "routes/index.tsx": "export default function Home() { return null; }\n",
    });
    const ctx = fakeDevContext(root);
    const watcher = createWatcherState(ctx);
    watcher.snapshot = await snapshotSources(ctx);
    watcher.pendingEvents = [
      { event: "change", file: join(root, ".hidden.ts") },
      { event: "add", file: join(root, "test/helper.ts") },
    ];
    watcher.schedule();
    await settle(150);
    expect(ctx.stats.watchBatches).toBeGreaterThan(0);

    const emitter = new Duplex({
      read() {},
      write(_c, _e, cb) {
        cb();
      },
    });
    const readyCtx = fakeDevContext(root, {
      vite: { watcher: emitter } as never,
    });
    const readyWatcher = createWatcherState(readyCtx);
    readyWatcher.snapshot = await snapshotSources(readyCtx);
    readyWatcher.started = true;
    attachWatcher(readyCtx, readyWatcher);
    emitter.emit("ready");
    await settle(80);
    expect(readyCtx.stats.watchBatches).toBe(0);
    emitter.emit("error", new Error("watch boom"));
    expect(readyCtx.stats.watchFailures).toBe(1);
  });

  it("starts dev past a missing vite plugin module", async () => {
    const app = await copyFixture("mini-plain");
    await writeFile(
      join(app, "kamski.config.ts"),
      [
        'import { defineConfig, definePlugin } from "@kamski-js/frontend";',
        "export default defineConfig({",
        '  plugins: [definePlugin({ name: "missing", vite: { module: "./lib/missing.ts" } })],',
        "});",
        "",
      ].join("\n"),
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(response.status).toBe(500);
      expect(await response.text()).toContain("missing");
    } finally {
      await server.close();
    }
  });
});

describe("final dev edge branches 3", () => {
  it("serves localized plugin routes and static paths that throw", async () => {
    const app = await copyFixture("mini-i18n");
    const server = await startDevServer(app, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/ja/`);
      expect(response.status).toBe(200);
    } finally {
      await server.close();
    }

    const throwing = await copyFixture("mini-plain");
    await mkdir(join(throwing, "routes", "blog"), { recursive: true });
    await writeFile(
      join(throwing, "routes", "blog", "[slug].tsx"),
      [
        'import { definePage } from "@kamski-js/frontend";\nimport { v } from "@kamski-js/validation";',
        "export const page = definePage({ params: v.object({ slug: v.string() }),",
        "  getStaticPaths() { throw new Error('paths boom'); },",
        '  render: "static",',
        "  load() { return {}; },",
        "});",
        "export default function Post() { return <p>post</p>; }",
        "",
      ].join("\n"),
    );
    const second = await startDevServer(throwing, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${second.port}/`);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("plain page");
    } finally {
      await second.close();
    }
  });

  it("rewrites absolute module imports and closes with a pending debounce", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "lib"), { recursive: true });
    await writeFile(join(app, "lib", "helper.ts"), "export const value = 1;\n");
    await writeFile(
      join(app, "routes", "index.tsx"),
      [
        'import { value } from "/lib/helper.ts";',
        "export default function Home() { return <p>{value}</p>; }",
        "",
      ].join("\n"),
    );
    const server = await startDevServer(app, { port: 0 });
    const response = await fetch(`http://127.0.0.1:${server.port}/routes/index.tsx`);
    expect(await response.text()).toContain("helper");
    await writeFile(
      join(app, "routes", "index.tsx"),
      "export default function Home() { return <p>edited</p>; }\n",
    );
    await until(async () => server.stats.watchBatches > 0, 2000).catch(() => false);
    await server.close();
    expect(server.shuttingDown).toBe(true);
  });

  it("surfaces client-only bundle failures during css extraction", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "lib"), { recursive: true });
    await writeFile(
      join(app, "kamski.config.ts"),
      [
        'import { defineConfig, definePlugin } from "@kamski-js/frontend";',
        "export default defineConfig({",
        '  plugins: [definePlugin({ name: "client-boom", vite: { module: "./lib/plugin.ts" } })],',
        "});",
        "",
      ].join("\n"),
    );
    await writeFile(
      join(app, "lib", "plugin.ts"),
      [
        'import { defineVitePlugin } from "@kamski-js/frontend";',
        "export default defineVitePlugin(() => ({",
        '  name: "client-boom",',
        "  transform(code, id, options) {",
        '    if (options?.ssr !== true && id.includes("entry-server")) {',
        '      throw new Error("client extract boom");',
        "    }",
        "    return null;",
        "  },",
        "}));",
        "",
      ].join("\n"),
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(response.status).toBe(200);
    } finally {
      await server.close();
    }
  });
});

describe("final dev edge branches 4", () => {
  it("snapshots past fifos and classifies content directory removal", async () => {
    const root = await appWith({ "lib/real.ts": "export {};\n" });
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    await promisify(execFile)("mkfifo", [join(root, "pipe")]);
    const ctx = fakeDevContext(root, { contentDirs: ["content/posts"] });
    expect([...(await snapshotSources(ctx)).keys()]).toEqual([join(root, "lib/real.ts")]);
    expect(watchChangeKind(ctx, "unlinkDir", join(root, "content/posts"))).toBe("structural");
    expect(watchChangeKind(ctx, "unlinkDir", join(root, "content/other"))).toBeNull();
  });

  it("classifies prepare output changes in every snapshot state", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "lib"), { recursive: true });
    await writeFile(join(app, "lib", "gen.ts"), "export const value = 1;\n");
    const preparePlugins = [{ inputs: [], outputs: ["lib/gen.ts"] }] as never;
    const classify = async (setup: (ctx: ReturnType<typeof fakeDevContext>) => Promise<void>) => {
      const ctx = fakeDevContext(app, { preparePlugins });
      const watcher = createWatcherState(ctx);
      watcher.snapshot = await snapshotSources(ctx);
      await setup(ctx);
      watcher.pendingEvents = [{ event: "change", file: join(app, "lib", "gen.ts") }];
      watcher.schedule();
      await settle(250);
      return ctx;
    };
    const unchanged = await classify(async () => {});
    expect(unchanged.stats.watchBatches).toBe(0);
    const edited = await classify(async () => {
      await writeFile(join(app, "lib", "gen.ts"), "export const value = 2222;\n");
    });
    expect(edited.stats.watchBatches).toBe(1);
    await writeFile(join(app, "lib", "gen.ts"), "export const value = 1;\n");
    const addedCtx = fakeDevContext(app, { preparePlugins });
    const addedWatcher = createWatcherState(addedCtx);
    addedWatcher.snapshot = new Map();
    addedWatcher.pendingEvents = [{ event: "change", file: join(app, "lib", "gen.ts") }];
    addedWatcher.schedule();
    await settle(250);
    expect(addedCtx.stats.watchBatches).toBe(1);
  });

  it("starts dev past an invalid config and localized sitemap root", async () => {
    const invalid = await copyFixture("mini-plain");
    await writeFile(join(invalid, "kamski.config.ts"), "export default { title: 42 };\n");
    const first = await startDevServer(invalid, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${first.port}/`);
      expect(response.status).toBe(500);
    } finally {
      await first.close();
    }
    const app = await copyFixture("mini-i18n");
    const index = join(app, "routes", "index.tsx");
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(index, "utf8");
    await writeFile(
      index,
      source.replace('render: "static",', 'render: "server",\nsitemap: true,'),
    );
    const second = await startDevServer(app, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${second.port}/ja/`);
      expect(response.status).toBe(200);
    } finally {
      await second.close();
    }
  });
});
