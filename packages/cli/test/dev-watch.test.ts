import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import type { DevContext } from "../src/dev/dev.ts";
import { snapshotSources, watchChangeKind } from "../src/dev/dev-watch.ts";

function fakeVite(getModulesByFile: (file: string) => Set<object> | undefined): DevContext["vite"] {
  return { moduleGraph: { getModulesByFile } } as unknown as DevContext["vite"];
}

async function makeApp(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-watch-"));
  const dirs = ["routes", "islands", "endpoints", "feeds", "images"];
  await Promise.all(
    dirs.map(async (dir) => {
      await mkdir(join(root, dir), { recursive: true });
    }),
  );
  await writeFile(join(root, "routes", "index.tsx"), "page");
  await writeFile(join(root, "islands", "Counter.tsx"), "island");
  await writeFile(join(root, "feeds", "blog.ts"), "feed v1");
  await writeFile(join(root, "images", "hero.png"), "png-bytes");
  await writeFile(join(root, "kamski.config.ts"), "config");
  return root;
}

function fakeCtx(root: string): DevContext {
  const config = resolveConfig({});
  return {
    assetsDir: join(root, "assets"),
    bundleFile: join(root, "bundle.js"),
    clients: new Set(),
    config,
    pageCacheGeneration: "gen",
    root,
    stamp: 0,
    status: { error: "not built" },
    vite: null,
    workersVariants: 0,
    contentDirs: [],
    stats: {
      broadcasts: 0,
      builds: 0,
      building: false,
      dirty: false,
      watchBatches: 0,
      watchFailures: 0,
    },
    workDir: join(root, ".kamski"),
  };
}

describe("snapshotSources", () => {
  it("watches routes, islands, endpoints, feeds, images, and the config file", async () => {
    const root = await makeApp();
    const snapshot = await snapshotSources(fakeCtx(root));
    const keys = [...snapshot.keys()];
    expect(keys).toContain(join(root, "routes", "index.tsx"));
    expect(keys).toContain(join(root, "islands", "Counter.tsx"));
    expect(keys).toContain(join(root, "feeds", "blog.ts"));
    expect(keys).toContain(join(root, "images", "hero.png"));
    expect(keys).toContain(join(root, "kamski.config.ts"));
    expect(keys).not.toContain(join(root, "kamski.server.ts"));
  });

  it("watches app source outside the convention directories", async () => {
    const root = await makeApp();
    const extra: [string, string][] = [
      ["auth.ts", "auth"],
      ["lib/api.ts", "api"],
      ["lib/data.json", "{}"],
      ["shared/styles.css", "body {}"],
      ["lib/notes.txt", "notes"],
      ["app.db", "db"],
      ["public/robots.txt", "robots"],
      ["public/app.js", "public js"],
      ["dist/bundle.js", "built"],
      ["node_modules/pkg/index.ts", "dep"],
      ["coverage/report.js", "coverage"],
      [".data/state.ts", "state"],
      [".kamski/entry.ts", "generated"],
      ["test/helper.ts", "test helper"],
      ["lib/test/helper.ts", "nested test helper"],
    ];
    await Promise.all(
      extra.map(async ([rel, content]) => {
        await mkdir(join(root, rel, ".."), { recursive: true });
        await writeFile(join(root, rel), content);
      }),
    );
    const snapshot = await snapshotSources(fakeCtx(root));
    const keys = [...snapshot.keys()];
    expect(keys).toContain(join(root, "auth.ts"));
    expect(keys).toContain(join(root, "lib", "api.ts"));
    expect(keys).toContain(join(root, "lib", "data.json"));
    expect(keys).toContain(join(root, "shared", "styles.css"));
    expect(keys).not.toContain(join(root, "lib", "notes.txt"));
    expect(keys).not.toContain(join(root, "app.db"));
    expect(keys).not.toContain(join(root, "public", "app.js"));
    expect(keys).not.toContain(join(root, "dist", "bundle.js"));
    expect(keys).not.toContain(join(root, "node_modules", "pkg", "index.ts"));
    expect(keys).not.toContain(join(root, "coverage", "report.js"));
    expect(keys).not.toContain(join(root, ".data", "state.ts"));
    expect(keys).not.toContain(join(root, ".kamski", "entry.ts"));
    expect(keys).not.toContain(join(root, "test", "helper.ts"));
    expect(keys).toContain(join(root, "lib", "test", "helper.ts"));
  });

  it("honors custom outDir and publicDir when skipping", async () => {
    const root = await makeApp();
    await mkdir(join(root, "build", "out"), { recursive: true });
    await writeFile(join(root, "build", "out", "bundle.js"), "built");
    await mkdir(join(root, "static"), { recursive: true });
    await writeFile(join(root, "static", "app.js"), "public js");
    await mkdir(join(root, "dist"), { recursive: true });
    await writeFile(join(root, "dist", "keep.ts"), "source");
    const ctx = fakeCtx(root);
    ctx.config = resolveConfig({ outDir: "build/out", publicDir: "static" });
    const keys = [...(await snapshotSources(ctx)).keys()];
    expect(keys).not.toContain(join(root, "build", "out", "bundle.js"));
    expect(keys).not.toContain(join(root, "static", "app.js"));
    expect(keys).toContain(join(root, "dist", "keep.ts"));
  });

  it("rejects when a convention directory is replaced by a file", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-dev-watch-"));
    await writeFile(join(root, "routes"), "not a directory");
    await expect(snapshotSources(fakeCtx(root))).rejects.toThrow(
      `routes is not a directory: ${join(root, "routes")}`,
    );
  });

  it("skips files that vanish before they can be inspected", async () => {
    const root = await makeApp();
    await symlink(join(root, "routes", "missing-target.tsx"), join(root, "routes", "gone.tsx"));
    const snapshot = await snapshotSources(fakeCtx(root));
    const keys = [...snapshot.keys()];
    expect(keys).not.toContain(join(root, "routes", "gone.tsx"));
    expect(keys).toContain(join(root, "routes", "index.tsx"));
  });

  it("watches the content declaration and collection directories", async () => {
    const root = await makeApp();
    await mkdir(join(root, "content", "posts"), { recursive: true });
    await writeFile(join(root, "kamski.content.ts"), "collections");
    await writeFile(join(root, "content", "posts", "hello.md"), "post");
    await writeFile(join(root, "content", "posts", "notes.txt"), "notes");
    const ctx = fakeCtx(root);
    ctx.contentDirs = ["content/posts"];
    const keys = [...(await snapshotSources(ctx)).keys()];
    expect(keys).toContain(join(root, "kamski.content.ts"));
    expect(keys).toContain(join(root, "content", "posts", "hello.md"));
    expect(keys).toContain(join(root, "content", "posts", "notes.txt"));
  });

  it("records feed and image files in the snapshot", async () => {
    const root = await makeApp();
    const ctx = fakeCtx(root);
    const before = await snapshotSources(ctx);
    await writeFile(join(root, "feeds", "blog.ts"), "feed v2 with more bytes");
    const after = await snapshotSources(ctx);
    expect(after.get(join(root, "feeds", "blog.ts"))).not.toBe(
      before.get(join(root, "feeds", "blog.ts")),
    );
    expect(after.has(join(root, "images", "hero.png"))).toBe(true);
  });
});

describe("watchChangeKind", () => {
  const root = "/app";
  const ctx = fakeCtx(root);
  const kind = (event: string, rel: string) => watchChangeKind(ctx, event, join(root, rel));

  it("classifies island edits separately from structural changes", () => {
    expect(kind("change", "islands/Counter.tsx")).toBe("hmr");
    expect(kind("add", "islands/Counter.tsx")).toBe("structural");
    expect(kind("unlink", "islands/Counter.tsx")).toBe("structural");
    expect(kind("change", "routes/index.tsx")).toBe("structural");
    expect(kind("change", "lib/api.ts")).toBe("structural");
    expect(kind("change", "lib/test/helper.ts")).toBe("structural");
    expect(kind("change", "auth.ts")).toBe("structural");
    expect(kind("change", "kamski.config.ts")).toBe("structural");
    expect(kind("change", "kamski.server.ts")).toBe("structural");
    expect(kind("change", "feeds/blog.ts")).toBe("structural");
    expect(kind("change", "images/hero.png")).toBe("structural");
    expect(kind("unlinkDir", "routes/blog")).toBe("structural");
    expect(kind("unlinkDir", "routes")).toBe("structural");
    expect(kind("add", "routes")).toBe("structural");
  });

  it("classifies edits to modules in the client graph as HMR", () => {
    const withGraph = fakeCtx(root),
      inGraph = new Set([
        join(root, "routes/app/items/index.tsx"),
        join(root, "routes/_layout.tsx"),
        join(root, "routes/_404.tsx"),
        join(root, "routes/app/_layout.tsx"),
        join(root, "Stryker was here!/api.ts"),
        join(root, "lib/api.ts"),
        join(root, "lib/empty.ts"),
        join(root, "endpoints/items.ts"),
        join(root, "feeds/blog.ts"),
        join(root, "images/hero.png"),
        join(root, "content/posts/hello.md"),
      ]);
    withGraph.contentDirs = ["content/posts"];
    withGraph.vite = fakeVite((file) => {
      if (file.endsWith("empty.ts")) {
        return new Set();
      }
      return inGraph.has(file) ? new Set([{}]) : undefined;
    });
    const graphKind = (event: string, rel: string) =>
      watchChangeKind(withGraph, event, join(root, rel));
    expect(graphKind("change", "routes/app/items/index.tsx")).toBe("hmr");
    expect(graphKind("change", "lib/api.ts")).toBe("hmr");
    expect(graphKind("change", "routes/_layout.tsx")).toBe("structural");
    expect(graphKind("change", "routes/_404.tsx")).toBe("structural");
    expect(graphKind("change", "routes/app/_layout.tsx")).toBe("structural");
    expect(graphKind("change", "Stryker was here!/api.ts")).toBe("hmr");
    expect(graphKind("change", "lib/empty.ts")).toBe("structural");
    expect(graphKind("change", "lib/other.ts")).toBe("structural");
    expect(graphKind("change", "endpoints/items.ts")).toBe("structural");
    expect(graphKind("change", "feeds/blog.ts")).toBe("structural");
    expect(graphKind("change", "images/hero.png")).toBe("structural");
    expect(graphKind("change", "content/posts/hello.md")).toBe("structural");
    expect(graphKind("add", "routes/app/items/index.tsx")).toBe("structural");
    expect(graphKind("unlink", "lib/api.ts")).toBe("structural");
  });

  it("classifies message dictionary edits as structural even in the client graph", () => {
    const withI18n = fakeCtx(root);
    withI18n.config = resolveConfig({
      i18n: { locales: ["en", "ja"] },
      lang: "en",
    });
    withI18n.vite = fakeVite(() => new Set([{}]));
    expect(watchChangeKind(withI18n, "change", join(root, "messages/en.ts"))).toBe("structural");
    expect(watchChangeKind(withI18n, "change", join(root, "lib/api.ts"))).toBe("hmr");
  });

  it("ignores files outside the watched source set", () => {
    expect(kind("change", "public/app.js")).toBeNull();
    expect(kind("change", "dist/bundle.js")).toBeNull();
    expect(kind("change", "node_modules/pkg/index.ts")).toBeNull();
    expect(kind("change", "coverage/report.js")).toBeNull();
    expect(kind("change", ".kamski/entry.ts")).toBeNull();
    expect(kind("change", ".data/state.ts")).toBeNull();
    expect(kind("change", "test/helper.ts")).toBeNull();
    expect(kind("change", "lib/notes.txt")).toBeNull();
    expect(kind("addDir", "routes/blog")).toBeNull();
    expect(kind("addDir", "routes")).toBeNull();
    expect(kind("unlinkDir", "lib")).toBeNull();
    expect(watchChangeKind(ctx, "change", root)).toBeNull();
    expect(watchChangeKind(ctx, "change", "/elsewhere/index.tsx")).toBeNull();
    expect(watchChangeKind(ctx, "change", "/app2/index.tsx")).toBeNull();
  });

  it("classifies content declaration and collection files as structural", () => {
    const withContent = fakeCtx(root);
    withContent.contentDirs = ["content/posts", "content/authors"];
    const contentKind = (event: string, rel: string) =>
      watchChangeKind(withContent, event, join(root, rel));
    expect(contentKind("change", "kamski.content.ts")).toBe("structural");
    expect(contentKind("change", "content/posts/hello.md")).toBe("structural");
    expect(contentKind("add", "content/posts/new.md")).toBe("structural");
    expect(contentKind("unlink", "content/authors/maya.yaml")).toBe("structural");
    expect(contentKind("change", "content/authors/ren.yml")).toBe("structural");
    expect(contentKind("change", "content/posts/notes.txt")).toBe("structural");
    expect(contentKind("unlinkDir", "content/posts")).toBe("structural");
    expect(kind("change", "data/authors.yaml")).toBe("structural");
  });

  it("honors custom outDir and publicDir", () => {
    const custom = fakeCtx(root);
    custom.config = resolveConfig({ outDir: "build/out", publicDir: "static" });
    expect(watchChangeKind(custom, "change", join(root, "build/out/bundle.js"))).toBeNull();
    expect(watchChangeKind(custom, "change", join(root, "static/app.js"))).toBeNull();
    expect(watchChangeKind(custom, "change", join(root, "dist/keep.ts"))).toBe("structural");
    expect(watchChangeKind(custom, "change", join(root, "public/app.js"))).toBe("structural");
  });
});
