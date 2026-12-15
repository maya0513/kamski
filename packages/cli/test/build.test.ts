import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { scanFiles } from "../src/build/build-helpers.ts";
import { islandEntrySource, loaderEntrySource } from "../src/build/entry-sources.ts";
import {
  frameworkAlias,
  frameworkBackendPaths,
  frameworkEntries,
  frameworkModuleSideEffects,
  frameworkRoots,
} from "../src/build/framework-paths.ts";
import { loadAppConfig } from "../src/build/prepare-build.ts";
import type { ServerEntryModule } from "@kamski-js/frontend/internal";
import { copyFixture, here } from "./fixture-helpers.ts";
import { serverEntryWith } from "./server-entry-helpers.ts";

const execFileAsync = promisify(execFile);
const mini = join(here, "fixtures", "mini"),
  miniPlain = join(here, "fixtures", "mini-plain"),
  miniEmptyConfig = join(here, "fixtures", "mini-empty-config"),
  miniMode = join(here, "fixtures", "mini-mode");

function entrySourceWith(overrides: Parameters<typeof serverEntryWith>[0] = {}): string {
  return serverEntryWith({
    feedsAbsDir: "/app/feeds",
    feedsFiles: [],
    imagesManifestFile: "/app/.kamski/images.ts",
    ...overrides,
  });
}

describe("entry sources", () => {
  it("generates a server entry with an app shell", () => {
    const src = entrySourceWith({
      appFile: "_app.tsx",
      islandFiles: ["Counter.tsx"],
      notfoundFile: "_404.tsx",
      pages: [{ pattern: "/", file: "index.tsx" }],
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
    const src = entrySourceWith();
    expect(src).toContain("const wrapped = content;");
  });
  it("generates layout wiring in the server entry", () => {
    const src = entrySourceWith({ layouts: [{ pattern: "/", file: "_layout.tsx" }] });
    expect(src).toContain('"/": Layout0.default,');
    expect(src).toContain('"/": Reflect.get(Layout0, "layout"),');
    expect(src).toContain("export const layoutDeclarations");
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

describe("framework roots and module side effects", () => {
  it("derives the framework package roots from the alias", () => {
    const alias = frameworkAlias(frameworkEntries(), frameworkBackendPaths()),
      roots = frameworkRoots(alias);
    expect(roots).toHaveLength(9);
    expect(roots.some((root) => root.endsWith("frontend/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("core/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("backend/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("validation/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("stores/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("auth/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("content/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("i18n/src"))).toBe(true);
    expect(roots.some((root) => root.endsWith("images/src"))).toBe(true);
  });
  it("marks only framework modules as side-effect free", () => {
    const sideEffects = frameworkModuleSideEffects([
      { find: "a", replacement: "/fw/frontend/src/client/client.ts" },
      { find: "b", replacement: "/fw/stores/src/sqlite.ts" },
      { find: "c", replacement: "/fw/core/src/index.ts" },
      { find: "d", replacement: "index" },
    ]);
    expect(sideEffects("/fw/frontend/src/render/render.ts")).toBe(false);
    expect(sideEffects("/fw/frontend/src/internal.ts?query")).toBe(false);
    expect(sideEffects("/fw/core/src/routing/match.ts")).toBe(false);
    expect(sideEffects("/app/routes/index.tsx")).toBe(true);
    expect(sideEffects("/fw/frontend-other/src/index.ts")).toBe(true);
    expect(sideEffects("preact")).toBe(true);
  });
  it("matches framework modules across windows and posix path forms", () => {
    const sideEffects = frameworkModuleSideEffects([
      { find: "a", replacement: String.raw`D:\fw\frontend\src\server\node.ts` },
    ]);
    expect(sideEffects("D:/fw/frontend/src/server/og-image-node.ts")).toBe(false);
    expect(sideEffects(String.raw`D:\fw\frontend\src\server\og-image-node.ts`)).toBe(false);
    expect(sideEffects("D:/app/routes/index.tsx")).toBe(true);
  });
});

describe("scanFiles and loadAppConfig", () => {
  it("scans recursively and returns sorted relative paths", async () => {
    const files = await scanFiles(join(mini, "routes"));
    expect(files).toEqual([
      "_404.tsx",
      "_app.tsx",
      "about.tsx",
      "blog/[slug].tsx",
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
    expect(fromSrc.markdown.endsWith("markdown.ts")).toBe(true);
    expect(fromSrc.content.endsWith(join("content", "src", "index.ts"))).toBe(true);
    const distDir = await mkdtemp(join(tmpdir(), "kamski-fw-"));
    await writeFile(join(distDir, "index.js"), "");
    await mkdir(join(distDir, "client"), { recursive: true });
    await writeFile(join(distDir, "client", "client.js"), "");
    await writeFile(join(distDir, "internal.js"), "");
    const fromDist = frameworkEntries(distDir);
    expect(fromDist.index.endsWith("index.js")).toBe(true);
    expect(fromDist.client.endsWith("client.js")).toBe(true);
    expect(fromDist.internal.endsWith("internal.js")).toBe(true);
    expect(fromDist.markdown.endsWith("markdown.js")).toBe(true);
    expect(fromDist.content).toBe("index");
    const mixedDir = await mkdtemp(join(tmpdir(), "kamski-fw-mix-"));
    await writeFile(join(mixedDir, "index.js"), "");
    await mkdir(join(mixedDir, "client"), { recursive: true });
    await writeFile(join(mixedDir, "client", "client.ts"), "");
    const mixed = frameworkEntries(mixedDir);
    expect(mixed.index.endsWith("index.js")).toBe(true);
    expect(mixed.client.endsWith("client.ts")).toBe(true);
  });
});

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
      checkFixture("mini"),
      checkFixture("mini-plain"),
      checkFixture("mini-layouts"),
      checkFixture("mini-nested"),
    ]);
    expect(results).toEqual(["", "", "", ""]);
  }, 120_000);
});

describe("buildApp", () => {
  it("builds the mini app: SSG pages, island loader, skipped SSR route", async () => {
    const app = await copyFixture("mini");
    const result = await buildApp(app);
    expect(result.skipped).toEqual(["/live"]);
    expect(result.written).toContain("dist/index.html");
    expect(result.written).toContain("dist/assets/client.js");
    expect(result.written).toContain("dist/assets/islands/Counter.js");
    expect(result.written).toContain("dist/assets/islands/Badge.js");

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
    expect(result.written).toContain("dist/404.html");
    expect(result.written).toContain("dist/robots.txt");
    const robots = await readFile(join(app, "dist", "robots.txt"), "utf8");
    expect(robots).toContain("User-agent: *");

    expect(existsSync(join(app, "dist", "assets", "client.js"))).toBe(true);
    expect(existsSync(join(app, "dist", "assets", "islands", "Counter.js"))).toBe(true);
    expect(existsSync(join(app, "dist", "client.js"))).toBe(false);
  }, 60_000);

  it("builds an app without config, shell or islands", async () => {
    const plain = await copyFixture("mini-plain");
    const result = await buildApp(plain);
    expect(result.written).toEqual(["dist/_headers", "dist/index.html"]);
    const headers = await readFile(join(plain, "dist", "_headers"), "utf8");
    expect(headers).toContain("/*\n\tReferrer-Policy: same-origin");
    expect(headers).toContain(
      "/*.html\n\tX-Frame-Options: SAMEORIGIN\n\tContent-Security-Policy: default-src 'self'; script-src 'self';",
    );
    expect(headers).toContain("/*.svg\n\tContent-Security-Policy: sandbox");
    const html = await readFile(join(plain, "dist", "index.html"), "utf8");
    expect(html).toContain("plain page");
    expect(html).not.toContain("<script");
  }, 60_000);

  it("merges a user public/_headers into the built headers file", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "public"), { recursive: true });
    await writeFile(join(app, "public", "_headers"), "/static/*\n\tCache-Control: public\n");
    const result = await buildApp(app);
    const headers = await readFile(join(app, "dist", "_headers"), "utf8");
    expect(headers).toContain("Referrer-Policy: same-origin");
    expect(headers).toContain("/static/*\n\tCache-Control: public\n");
    expect(result.written.filter((file) => file === "dist/_headers")).toHaveLength(1);
  }, 60_000);

  it("rejects duplicate island names across subdirectories", async () => {
    const app = await copyFixture("mini-dup-islands");
    await expect(buildApp(app)).rejects.toThrow('duplicate island name "Counter"');
  });

  it("rejects island files without a default export", async () => {
    const app = await copyFixture("mini-island-helper");
    await expect(buildApp(app)).rejects.toThrow('island file "format.ts" has no default export');
  });

  it("rejects dynamic routes without getStaticPaths", async () => {
    await expect(buildApp(await copyFixture("mini-bad"))).rejects.toThrow(
      "must export getStaticPaths",
    );
  }, 60_000);

  it("builds .ts islands and emits a shared chunk for common code", async () => {
    const app = await copyFixture("mini-two-islands");
    const result = await buildApp(app);
    expect(result.written).toContain("dist/assets/islands/Counter.js");
    expect(result.written).toContain("dist/assets/islands/Plain.js");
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
    const app = await copyFixture("mini-two-islands");
    await buildApp(app);
    const stale = join(app, "dist", "assets", "islands", "Stale.js");
    await writeFile(stale, "stale");
    expect(existsSync(stale)).toBe(true);
    const result = await buildApp(app);
    expect(result.written).toContain("dist/assets/islands/Counter.js");
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(join(app, "dist", "assets", "islands", "Plain.js"))).toBe(true);
  }, 120_000);

  it("does not let lookalike package names hijack the kamski alias", async () => {
    await expect(buildApp(await copyFixture("mini-alias-extra"))).rejects.toThrow(
      'failed to resolve import "@kamski-js/frontend-extra"',
    );
    await expect(buildApp(await copyFixture("mini-alias-my"))).rejects.toThrow(
      'failed to resolve import "x@kamski-js/frontend"',
    );
  }, 60_000);
});

describe("buildApp routes/api rejection", () => {
  it("rejects an app that still uses routes/api, guiding to endpoints", async () => {
    const app = await copyFixture("mini-api");
    await expect(buildApp(app)).rejects.toThrow(
      "routes/api is no longer supported: api/created.ts",
    );
    await expect(buildApp(app)).rejects.toThrow(
      "move API routes to the endpoints directory as defineEndpoint() declarations",
    );
  }, 60_000);
});

describe("buildApp layouts", () => {
  it("applies layouts by directory, with params, including the 404 page", async () => {
    const app = await copyFixture("mini-layouts");
    const result = await buildApp(app);
    expect(result.written).toContain("dist/assets/client.js");
    expect(result.written).toContain("dist/assets/islands/Chip.js");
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
    const app = await copyFixture("mini-nested");
    const result = await buildApp(app);
    expect(result.written).toContain("dist/assets/islands/Frame.js");
    expect(result.written).toContain("dist/assets/islands/Inner.js");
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
    const app = await copyFixture("mini-nested");
    await buildApp(app);
    const bundle = join(app, ".kamski", "internal", "server", "entry-server.js");
    const mod = (await import(bundle)) as ServerEntryModule;
    const config = await loadAppConfig(app);
    const rendered = await mod.renderRoute("/blog/[slug]", "/blog/one", { slug: "one" }, config);
    expect(JSON.stringify(rendered)).toContain("post one / first post");
    const missing = await mod.renderRoute("/blog/[slug]", "/blog/wrong", { slug: "wrong" }, config);
    expect(missing).toEqual({ notfound: true });
  }, 60_000);
});
