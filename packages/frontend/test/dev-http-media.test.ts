import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ServerEntryModule } from "../src/build/build.ts";
import { resolveConfig } from "../src/config.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import type { DevContext, DevState } from "../src/dev/dev.ts";
import { createRouter } from "../src/routing/router.ts";

function fakeModule(): ServerEntryModule {
  return {
    pageModes: {},
    endpointList: [],
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    features: { endpointCount: 0, hasLoad: false },
    hooks: null,
    middleware: null,
    openApiDocument: null,
    renderAll: async () => {
      await Promise.resolve();
      return [];
    },
    enumerateStaticPaths: async () => {
      await Promise.resolve();
      return {};
    },
    renderFeeds: async () => {
      await Promise.resolve();
      return [];
    },
    renderRoute: async () => {
      await Promise.resolve();
      return { skipped: true };
    },
    renderRuntimeRoute: async () => {
      await Promise.resolve();
      return { skipped: true };
    },
  };
}

async function startServer(withState: boolean): Promise<{ server: Server; root: string }> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-media-"));
  const config = resolveConfig({});
  const workDir = join(root, ".kamski");
  await mkdir(join(workDir, "images"), { recursive: true });
  await writeFile(join(workDir, "images", "hero.png"), "generated-png");
  await mkdir(join(root, "public"), { recursive: true });
  await writeFile(join(root, "public", "feed.xml"), "public decoy feed");
  const state: DevState = {
    config,
    feeds: new Map([["/feed.xml", "<rss>generated feed</rss>"]]),
    hasError: false,
    hasNotfound: false,
    module: fakeModule(),
    pages: createRouter([{ pattern: "/live", value: "/live" }]),
  };
  const ctx: DevContext = {
    assetsDir: join(root, "assets"),
    bundleFile: join(root, "bundle.js"),
    clients: new Set(),
    config,
    root,
    stamp: 0,
    status: withState ? { state } : { error: "build failed" },
    vite: null,
    workersVariants: 0,
    workDir,
  };
  const server = createServer(createRequestHandler(ctx));
  await new Promise<void>((resolvePromise) => {
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  return { root, server };
}

function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server has no port");
  }
  return address.port;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    server.close(() => {
      resolvePromise();
    });
  });
}

describe("dev serving of generated feeds and images", () => {
  let server: Server;
  beforeAll(async () => {
    ({ server } = await startServer(true));
  });
  afterAll(async () => {
    await closeServer(server);
  });

  it("serves the generated feed ahead of the public file with the same path", async () => {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/feed.xml`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/rss+xml");
    expect(await res.text()).toBe("<rss>generated feed</rss>");
  });

  it("serves generated images from the staging directory", async () => {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/images/hero.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/png");
    expect(await res.text()).toBe("generated-png");
  });

  it("falls through for unknown images and feed paths", async () => {
    const image = await fetch(`http://127.0.0.1:${portOf(server)}/images/missing.png`);
    expect(image.status).toBe(404);
    const feed = await fetch(`http://127.0.0.1:${portOf(server)}/other.xml`);
    expect(feed.status).toBe(404);
  });
});

describe("dev serving while the build is broken", () => {
  let server: Server;
  beforeAll(async () => {
    ({ server } = await startServer(false));
  });
  afterAll(async () => {
    await closeServer(server);
  });

  it("still serves generated images, and public files shadow the error for feeds", async () => {
    const image = await fetch(`http://127.0.0.1:${portOf(server)}/images/hero.png`);
    expect(image.status).toBe(200);
    expect(await image.text()).toBe("generated-png");
    const feed = await fetch(`http://127.0.0.1:${portOf(server)}/feed.xml`);
    expect(feed.status).toBe(200);
    expect(await feed.text()).toBe("public decoy feed");
  });
});
