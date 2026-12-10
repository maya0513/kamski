import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import {
  buildApp,
  frameworkEntries,
  islandEntrySource,
  loadAppConfig,
  loaderEntrySource,
  scanFiles,
  serverEntrySource,
  type ServerEntryModule,
} from "../src/build/build.ts";

const here = import.meta.dirname;
const execFileAsync = promisify(execFile);
const mini = join(here, "fixtures", "mini"),
  miniBad = join(here, "fixtures", "mini-bad"),
  miniPlain = join(here, "fixtures", "mini-plain"),
  miniEmptyConfig = join(here, "fixtures", "mini-empty-config"),
  miniDupIslands = join(here, "fixtures", "mini-dup-islands"),
  miniIslandHelper = join(here, "fixtures", "mini-island-helper"),
  miniTwoIslands = join(here, "fixtures", "mini-two-islands"),
  miniMode = join(here, "fixtures", "mini-mode"),
  miniAliasExtra = join(here, "fixtures", "mini-alias-extra"),
  miniAliasMy = join(here, "fixtures", "mini-alias-my");
const miniApi = join(here, "fixtures", "mini-api");
const miniLayouts = join(here, "fixtures", "mini-layouts");
const miniNested = join(here, "fixtures", "mini-nested");

describe("entry sources", () => {
  it("generates a server entry with an app shell", () => {
    const src = serverEntrySource({
      appFile: "_app.tsx",
      backendRouteTable: null,
      backendDispatch: null,
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      feedsAbsDir: "/app/feeds",
      feedsFiles: [],
      frameworkInternal: "/fw/internal.ts",
      imagesManifestFile: "/app/.kamski/images.ts",
      islandFiles: ["Counter.tsx"],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: "_404.tsx",
      openapi: null,
      pages: [{ pattern: "/", file: "index.tsx" }],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(src).toContain('"/404": routeModule<AppCtx>(mod1)');
    expect(src).not.toContain("@ts-nocheck");
    expect(src).toContain("config: KamskiConfig");
    expect(src).toContain("islandInfo");
    expect(src).toContain('{ name: "Counter", src: "/assets/islands/Counter.js" }');
    expect(src).toContain("AppShell");
    expect(src).toContain("renderAll");
  });
  it("generates a server entry without an app shell", () => {
    const src = serverEntrySource({
      appFile: null,
      backendRouteTable: null,
      backendDispatch: null,
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      feedsAbsDir: "/app/feeds",
      feedsFiles: [],
      frameworkInternal: "/fw/internal.ts",
      imagesManifestFile: "/app/.kamski/images.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [],
      notfoundFile: null,
      openapi: null,
      pages: [],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(src).toContain("const wrapped = content;");
  });
  it("generates layout wiring in the server entry", () => {
    const src = serverEntrySource({
      appFile: null,
      backendRouteTable: null,
      backendDispatch: null,
      backendIndex: null,
      endpointsAbsDir: "/app/endpoints",
      endpointsFiles: [],
      errorFile: null,
      feedsAbsDir: "/app/feeds",
      feedsFiles: [],
      frameworkInternal: "/fw/internal.ts",
      imagesManifestFile: "/app/.kamski/images.ts",
      islandFiles: [],
      islandsAbsDir: "/app/islands",
      layouts: [{ pattern: "/", file: "_layout.tsx" }],
      notfoundFile: null,
      openapi: null,
      pages: [],
      root: "/app",
      routesDir: "routes",
      serverFile: null,
    });
    expect(src).toContain('"/": Layout0,');
    expect(src).toContain('const layoutPatterns: string[] = ["/"]');
    expect(src).toContain("renderRoute");
    expect(src).toContain("layoutPatternsFor(layoutPatterns, pattern)");
  });
  it("generates a loader entry and per-island entries", () => {
    const loader = loaderEntrySource("/fw/client.ts");
    expect(loader).toContain("mountIslands");
    expect(loader).toContain("await mountIslands();");
    expect(loader).not.toContain("@ts-nocheck");
    const island = islandEntrySource("/app/islands/Counter.tsx");
    expect(island).toContain("export default def.definition.component;");
    expect(island).toContain("Counter.tsx");
    expect(island).not.toContain("@ts-nocheck");
  });
});

describe("scanFiles and loadAppConfig", () => {
  it("scans recursively and returns sorted relative paths", async () => {
    const files = await scanFiles(join(mini, "routes"));
    expect(files).toEqual([
      "_404.tsx",
      "_app.tsx",
      "about.tsx",
      join("blog", "[slug].tsx"),
      "index.tsx",
      "live.tsx",
    ]);
  });
  it("returns [] for a missing directory", async () => {
    expect(await scanFiles(join(mini, "nope"))).toEqual([]);
  });
  it("passes the production mode to function configs", async () => {
    expect((await loadAppConfig(miniMode)).title).toBe("mode is production");
  });
  it("loads kamski.config.ts and falls back to defaults", async () => {
    expect((await loadAppConfig(mini)).title).toBe("mini");
    expect((await loadAppConfig(miniPlain)).title).toBe("kamski app");
    await expect(loadAppConfig(miniEmptyConfig)).rejects.toThrow("config must export");
  });
  it("resolves framework entries for src and dist layouts", async () => {
    const fromSrc = frameworkEntries();
    expect(fromSrc.index.endsWith("index.ts")).toBe(true);
    expect(fromSrc.client.endsWith("client.ts")).toBe(true);
    expect(fromSrc.internal.endsWith("internal.ts")).toBe(true);
    const distDir = await mkdtemp(join(tmpdir(), "kamski-fw-"));
    await writeFile(join(distDir, "index.js"), "");
    await mkdir(join(distDir, "client"), { recursive: true });
    await writeFile(join(distDir, "client", "client.js"), "");
    await writeFile(join(distDir, "internal.js"), "");
    const fromDist = frameworkEntries(distDir);
    expect(fromDist.index.endsWith("index.js")).toBe(true);
    expect(fromDist.client.endsWith("client.js")).toBe(true);
    expect(fromDist.internal.endsWith("internal.js")).toBe(true);
    const mixedDir = await mkdtemp(join(tmpdir(), "kamski-fw-mix-"));
    await writeFile(join(mixedDir, "index.js"), "");
    await mkdir(join(mixedDir, "client"), { recursive: true });
    await writeFile(join(mixedDir, "client", "client.ts"), "");
    const mixed = frameworkEntries(mixedDir);
    expect(mixed.index.endsWith("index.js")).toBe(true);
    expect(mixed.client.endsWith("client.ts")).toBe(true);
  });
});

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

async function checkFixture(fixture: string): Promise<string> {
  const tscBin = join(here, "..", "node_modules", "typescript", "bin", "tsc");
  const app = await copyFixture(fixture);
  const scope = join(app, "node_modules", "@kamski-js");
  await mkdir(scope, { recursive: true });
  await symlink(join(here, "..", "..", "frontend"), join(scope, "frontend"), "dir");
  await symlink(join(here, "..", "..", "backend"), join(scope, "backend"), "dir");
  await buildApp(app);
  const checkConfig = {
    compilerOptions: { noEmit: true, types: [] },
    extends: join(here, "..", "..", "..", "tsconfig.base.json"),
    include: [".kamski/entry-*.tsx"],
  };
  const configPath = join(app, "tsconfig.kamski-check.json");
  await writeFile(configPath, JSON.stringify(checkConfig));
  const output = await execFileAsync(process.execPath, [tscBin, "-p", configPath]).then(
    () => "",
    (error: unknown) => {
      const e = error as { stdout?: string; stderr?: string };
      return (e.stdout ?? "") + (e.stderr ?? "");
    },
  );
  const appPrefix = `${relative(join(here, ".."), app)}/`;
  const blocks = output.split(/^(?=\S.*\(\d+,\d+\): error TS)/mu);
  return blocks.filter((block) => block.startsWith(appPrefix)).join("");
}

describe("generated entries", () => {
  it("type-check under the project compiler settings", async () => {
    const results = await Promise.all([
      checkFixture(mini),
      checkFixture(miniPlain),
      checkFixture(miniLayouts),
      checkFixture(miniNested),
    ]);
    expect(results).toEqual(["", "", "", ""]);
  }, 120_000);
});

describe("buildApp", () => {
  it("builds the mini app: SSG pages, island loader, skipped SSR route", async () => {
    const app = await copyFixture(mini);
    const result = await buildApp(app);
    expect(result.skipped).toEqual(["/live"]);
    expect(result.written).toContain(join("dist", "index.html"));
    expect(result.written).toContain(join("dist", "assets", "client.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Counter.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Badge.js"));

    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("<title>mini</title>");
    expect(home).toContain('data-app="mini"');
    expect(home).toContain('data-kamski-island="Counter"');
    expect(home).toContain('data-kamski-src="/assets/islands/Counter.js"');
    expect(home).toContain("count 3");
    expect(home).toContain("/assets/client.js");

    const about = await readFile(join(app, "dist", "about", "index.html"), "utf8");
    expect(about).toContain("about mini");
    expect(about).not.toContain("client.js");

    const post = await readFile(join(app, "dist", "blog", "hello", "index.html"), "utf8");
    expect(post).toContain("post hello props yes");

    const notFound = await readFile(join(app, "dist", "404.html"), "utf8");
    expect(notFound).toContain("mini not found");
    expect(notFound).toContain('data-app="mini"');
    expect(result.written).toContain(join("dist", "404.html"));
    expect(result.written).toContain(join("dist", "robots.txt"));
    const robots = await readFile(join(app, "dist", "robots.txt"), "utf8");
    expect(robots).toContain("User-agent: *");

    expect(existsSync(join(app, "dist", "assets", "client.js"))).toBe(true);
    expect(existsSync(join(app, "dist", "assets", "islands", "Counter.js"))).toBe(true);
    expect(existsSync(join(app, "dist", "client.js"))).toBe(false);
  }, 60_000);

  it("builds an app without config, shell or islands", async () => {
    const plain = await copyFixture(miniPlain);
    const result = await buildApp(plain);
    expect(result.written).toEqual([join("dist", "index.html")]);
    const html = await readFile(join(plain, "dist", "index.html"), "utf8");
    expect(html).toContain("plain page");
    expect(html).not.toContain("<script");
  }, 60_000);

  it("rejects duplicate island names across subdirectories", async () => {
    const app = await copyFixture(miniDupIslands);
    await expect(buildApp(app)).rejects.toThrow('duplicate island name "Counter"');
  });

  it("rejects island files without a default export", async () => {
    const app = await copyFixture(miniIslandHelper);
    await expect(buildApp(app)).rejects.toThrow('island file "format.ts" has no default export');
  });

  it("rejects dynamic routes without getStaticPaths", async () => {
    await expect(buildApp(await copyFixture(miniBad))).rejects.toThrow(
      "must export getStaticPaths",
    );
  }, 60_000);

  it("builds .ts islands and emits a shared chunk for common code", async () => {
    const app = await copyFixture(miniTwoIslands);
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "assets", "islands", "Counter.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Plain.js"));
    const shared = result.written.find((w) => /shared-[^/]+\.js$/u.test(w));
    if (shared === undefined) {
      throw new Error("shared chunk was not emitted");
    }
    expect(existsSync(join(app, shared))).toBe(true);
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain('data-kamski-island="Plain"');
    expect(home).toContain("plain island");
  }, 60_000);

  it("rebuilds the same root and drops stale island assets", async () => {
    const app = await copyFixture(miniTwoIslands);
    await buildApp(app);
    const stale = join(app, "dist", "assets", "islands", "Stale.js");
    await writeFile(stale, "stale");
    expect(existsSync(stale)).toBe(true);
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "assets", "islands", "Counter.js"));
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(join(app, "dist", "assets", "islands", "Plain.js"))).toBe(true);
  }, 120_000);

  it("does not let lookalike package names hijack the kamski alias", async () => {
    await expect(buildApp(await copyFixture(miniAliasExtra))).rejects.toThrow(
      'failed to resolve import "@kamski-js/frontend-extra"',
    );
    await expect(buildApp(await copyFixture(miniAliasMy))).rejects.toThrow(
      'failed to resolve import "x@kamski-js/frontend"',
    );
  }, 60_000);
});

describe("buildApp routes/api rejection", () => {
  it("rejects an app that still uses routes/api, guiding to endpoints", async () => {
    const app = await copyFixture(miniApi);
    await expect(buildApp(app)).rejects.toThrow(
      "routes/api is no longer supported: api/created.ts",
    );
    await expect(buildApp(app)).rejects.toThrow(
      "move API routes to the endpoints directory as endpoint() declarations",
    );
  }, 60_000);
});

describe("buildApp layouts", () => {
  it("applies layouts by directory, with params, including the 404 page", async () => {
    const app = await copyFixture(miniLayouts);
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "assets", "client.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Chip.js"));
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain('data-layout="root"');
    expect(home).toContain('data-root-param="none"');
    expect(home).not.toContain('data-layout="blog"');
    expect(home).toContain("layout home");
    expect(home).toContain('data-kamski-island="Chip"');
    const about = await readFile(join(app, "dist", "about", "index.html"), "utf8");
    expect(about).toContain('data-layout="root"');
    expect(about).not.toContain('data-layout="blog"');
    const blogIndex = await readFile(join(app, "dist", "blog", "index.html"), "utf8");
    expect(blogIndex.indexOf('data-layout="root"')).toBeLessThan(
      blogIndex.indexOf('data-layout="blog"'),
    );
    expect(blogIndex).toContain('data-blog-param="index"');
    const post = await readFile(join(app, "dist", "blog", "hello", "index.html"), "utf8");
    expect(post.indexOf('data-layout="root"')).toBeLessThan(post.indexOf('data-layout="blog"'));
    expect(post).toContain('data-root-param="hello"');
    expect(post).toContain('data-blog-param="hello"');
    expect(post).toContain("layout post hello");
    const notFound = await readFile(join(app, "dist", "404.html"), "utf8");
    expect(notFound).toContain('data-layout="root"');
    expect(notFound).not.toContain('data-layout="blog"');
    expect(notFound).toContain("layout not found");
  }, 60_000);
});

describe("buildApp v0.3 fixture", () => {
  it("emits meta tags and island children, and builds both islands", async () => {
    const app = await copyFixture(miniNested);
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "assets", "islands", "Frame.js"));
    expect(result.written).toContain(join("dist", "assets", "islands", "Inner.js"));
    expect(result.skipped).toEqual(["/live"]);
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain('<meta property="og:title" content="mini-nested">');
    expect(home).toContain('<meta name="description" content="nested home">');
    expect(home).toContain('<meta property="og:image" content="/og.png">');
    expect(home).toContain("<kamski-children><p>static child</p>");
    expect(home).toContain('data-kamski-island="Inner"');
    expect(home).toContain("frame outer");
    const post = await readFile(join(app, "dist", "blog", "one", "index.html"), "utf8");
    expect(post).toContain("post one / first post");
    expect(post).not.toContain("og:title");
  }, 60_000);

  it("runs load with the given params in renderRoute and reports notFound for unknown slugs", async () => {
    const app = await copyFixture(miniNested);
    await buildApp(app);
    const bundle = join(app, ".kamski", "server", "entry-server.js");
    const mod = (await import(bundle)) as ServerEntryModule;
    const config = await loadAppConfig(app);
    const rendered = await mod.renderRoute("/blog/[slug]", "/blog/one", { slug: "one" }, config);
    expect(JSON.stringify(rendered)).toContain("post one / first post");
    const missing = await mod.renderRoute("/blog/[slug]", "/blog/wrong", { slug: "wrong" }, config);
    expect(missing).toEqual({ notfound: true });
  }, 60_000);
});
