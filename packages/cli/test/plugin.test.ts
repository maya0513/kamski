import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { publicFilePathname } from "../src/build/build-helpers.ts";
import { assertClientImport } from "../src/build/client-boundary.ts";
import { writeServerEntry } from "../src/build/build-outputs.ts";
import { frameworkAlias, frameworkEntries } from "../src/build/framework-paths.ts";
import { hooksSource, middlewareLines, pluginServerLines } from "../src/build/generated-sources.ts";
import {
  collectAppPluginOutputs,
  collectPluginOutputs,
  declaredPluginModules,
  hasBuildPlugins,
  pluginModuleSpecifier,
  pluginReservedPaths,
} from "../src/build/plugin-outputs.ts";
import { watchChangeKind } from "../src/dev/dev-watch.ts";
import type { DevContext } from "../src/dev/dev-context.ts";
import { serverEntryWith } from "./server-entry-helpers.ts";

const context = {
  endpoints: [{ method: "GET", path: "/api/items" }],
  feeds: ["/feed.xml"],
  lang: "en",
  pages: ["/", "/about"],
  site: "https://example.test",
  title: "Example",
};

async function pluginApp(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-plugin-"));
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({
      imports: { "#kamski/*": "./.kamski/*.ts" },
      name: "plugin-app",
      type: "module",
    }),
  );
  await Promise.all(
    Object.entries(files).map(async ([path, source]) => {
      await mkdir(join(root, path, ".."), { recursive: true });
      await writeFile(join(root, path), source);
    }),
  );
  return root;
}

function brokenConfig(module: string) {
  return resolveConfig({ plugins: [{ build: { module }, name: "broken" }] });
}

async function collect(
  root: string,
  config: ReturnType<typeof resolveConfig>,
  reserved: ReadonlyMap<string, string> = new Map(),
) {
  return collectPluginOutputs({
    alias: frameworkAlias(frameworkEntries(), null),
    config,
    context,
    reserved,
    root,
    workDir: join(root, ".kamski"),
  });
}

describe("plugin server entry generation", () => {
  it("imports plugin server modules and composes them around the app declarations", () => {
    const source = serverEntryWith({
      plugins: [
        {
          exportName: "default",
          name: "first",
          optionsJson: '{"on":true}',
          specifier: "/app/lib/first.ts",
        },
        {
          exportName: "server",
          name: "second",
          optionsJson: null,
          specifier: "@acme/second/server",
        },
      ],
      serverFile: "/app/kamski.server.ts",
    });
    expect(source).toContain('import plugin0 from "/app/lib/first.ts";');
    expect(source).toContain('import { server as plugin1 } from "@acme/second/server";');
    expect(source).toContain('resolveServerPlugin("first", plugin0, {"on":true})');
    expect(source).toContain('resolveServerPlugin("second", plugin1, undefined)');
    expect(source).toContain("composePluginMiddleware(pluginServerContributions.map");
    expect(source).toContain("composePluginHooks(pluginServerContributions.map");
    expect(source).toContain("composePluginHooks,");
    expect(source).toContain("resolveServerPlugin,");
  });

  it("keeps the generated entry unchanged without plugins", () => {
    const source = serverEntryWith();
    expect(source).toContain("export const middleware: Middleware | null = null;");
    expect(source).toContain("export const hooks: DispatchHooks<AppCtx> | null = null;");
    expect(source).not.toContain("pluginServerContributions");
    expect(pluginServerLines([])).toEqual([]);
    expect(middlewareLines(true, true).join("\n")).toContain("const appMiddleware");
    expect(middlewareLines(false, true)).toEqual([
      "const appMiddleware: Middleware | null = null;",
    ]);
    expect(hooksSource(false, true)[0]).toContain(", null);");
    expect(hooksSource(true, true)[0]).toContain("serverDeclaration.hooks");
  });
});

describe("plugin server entry writing", () => {
  it("resolves relative and package server modules into the generated entry", async () => {
    const root = await pluginApp({}),
      entry = await writeServerEntry({
        backendInputs: {
          backend: null,
          endpointsAbsDir: join(root, "endpoints"),
          endpointsFiles: [],
          serverFile: null,
        },
        config: resolveConfig({
          plugins: [
            { name: "local", server: { module: "./lib/server.ts", options: { on: true } } },
            { name: "pkg", server: { export: "server", module: "@acme/pkg/server" } },
            { build: { module: "./lib/build.ts" }, name: "build-only" },
          ],
        }),
        feedsFiles: [],
        framework: { index: "/fw/index.ts", internal: "/fw/internal.ts", markdown: "/fw/md.ts" },
        islandFiles: [],
        islandsAbs: join(root, "islands"),
        manifest: {
          appFile: null,
          errorFile: null,
          layouts: [],
          middlewareFiles: [],
          notfoundFile: null,
          routes: [],
        },
        openapi: null,
        pages: [],
        root,
        workDir: join(root, ".kamski"),
      }),
      source = await readFile(entry, "utf8");
    expect(source).toContain(
      `import plugin0 from ${JSON.stringify(join(root, "lib/server.ts").split("\\").join("/"))};`,
    );
    expect(source).toContain('import { server as plugin1 } from "@acme/pkg/server";');
    expect(source).toContain('resolveServerPlugin("local", plugin0, {"on":true})');
    expect(source).toContain('resolveServerPlugin("pkg", plugin1, undefined)');
  });
});
describe("plugin build outputs", () => {
  it("loads relative and package build modules with their declared options", async () => {
    const root = await pluginApp({
      "lib/robots.ts": `
        import { defineBuildPlugin } from "@kamski-js/frontend";
        export default defineBuildPlugin((options) => ({
          outputs: [
            { path: "/robots.txt", content: (ctx) => "Sitemap: " + ctx.site + "/sitemap.xml\\nDisallow: " + options.disallow + "\\n" },
            { path: "/pages.txt", content: (ctx) => ctx.pages.join("\\n") + "\\n" },
          ],
        }));
      `,
      "node_modules/@acme/security/package.json": JSON.stringify({
        exports: { "./build": "./build.js" },
        name: "@acme/security",
        type: "module",
      }),
      "node_modules/@acme/security/build.js": `
        export const build = { outputs: [{ path: "/.well-known/security.txt", content: "Contact: mailto:security@example.test\\n" }] };
      `,
    });
    const config = resolveConfig({
      plugins: [
        { build: { module: "./lib/robots.ts", options: { disallow: "/search" } }, name: "robots" },
        { build: { export: "build", module: "@acme/security/build" }, name: "@acme/security" },
        { name: "server-only", server: { module: "./lib/server.ts" } },
      ],
      site: "https://example.test",
    });
    expect(hasBuildPlugins(config)).toBe(true);
    expect(hasBuildPlugins(resolveConfig())).toBe(false);
    expect(declaredPluginModules(root, config)).toEqual({
      paths: [join(root, "lib/robots.ts"), join(root, "lib/server.ts")],
      specifiers: ["@acme/security/build"],
    });
    expect(pluginModuleSpecifier(root, "./lib/robots.ts")).toBe(join(root, "lib/robots.ts"));
    expect(pluginModuleSpecifier(root, "@acme/security/build")).toBe("@acme/security/build");
    const outputs = await collect(root, config);
    expect(outputs.map((output) => output.path)).toEqual([
      "/robots.txt",
      "/pages.txt",
      "/.well-known/security.txt",
    ]);
    expect(outputs[0]?.content).toBe(
      "Sitemap: https://example.test/sitemap.xml\nDisallow: /search\n",
    );
    expect(outputs[1]?.content).toBe("/\n/about\n");
    expect(outputs[2]?.plugin).toBe("@acme/security");
  });

  it("returns no outputs without build plugins and reloads with a cache bust", async () => {
    const root = await pluginApp({
      "lib/build.ts": `export default { outputs: [{ path: "/a.txt", content: "a" }] };`,
    });
    await expect(collect(root, resolveConfig())).resolves.toEqual([]);
    const config = resolveConfig({ plugins: [{ build: { module: "./lib/build.ts" }, name: "a" }] });
    const args = {
      alias: frameworkAlias(frameworkEntries(), null),
      cacheBust: "1",
      config,
      context,
      reserved: new Map<string, string>(),
      root,
      workDir: join(root, ".kamski"),
    };
    await expect(collectPluginOutputs(args)).resolves.toMatchObject([{ content: "a" }]);
    await writeFile(
      join(root, "lib/build.ts"),
      `export default { outputs: [{ path: "/a.txt", content: "b" }] };`,
    );
    await expect(collectPluginOutputs({ ...args, cacheBust: "2" })).resolves.toMatchObject([
      { content: "b" },
    ]);
  });

  it("rejects outputs that conflict with reserved paths or other plugins", async () => {
    const root = await pluginApp({
      "lib/a.ts": `export default { outputs: [{ path: "/robots.txt", content: "a" }] };`,
      "lib/b.ts": `export default { outputs: [{ path: "/robots.txt", content: "b" }] };`,
    });
    const config = resolveConfig({
      plugins: [
        { build: { module: "./lib/a.ts" }, name: "a" },
        { build: { module: "./lib/b.ts" }, name: "b" },
      ],
    });
    await expect(collect(root, config)).rejects.toThrow(
      'plugin "b" build output /robots.txt conflicts with plugin "a"',
    );
    const single = resolveConfig({ plugins: [{ build: { module: "./lib/a.ts" }, name: "a" }] });
    await expect(
      collect(root, single, new Map([["/robots.txt", "the public file robots.txt"]])),
    ).rejects.toThrow("conflicts with the public file robots.txt");
  });

  it("names the plugin when producing an output fails or returns a non-string", async () => {
    const root = await pluginApp({
      "lib/throws.ts": `export default { outputs: [{ path: "/a.txt", content: () => { throw new Error("boom"); } }] };`,
      "lib/number.ts": `export default { outputs: [{ path: "/a.txt", content: () => 3 }] };`,
      "lib/invalid.ts": `export default { outputs: [] };`,
    });
    await expect(collect(root, brokenConfig("./lib/throws.ts"))).rejects.toThrow(
      'plugin "broken" build output /a.txt failed: boom',
    );
    await expect(collect(root, brokenConfig("./lib/number.ts"))).rejects.toThrow(
      'plugin "broken" build output /a.txt content must be a string',
    );
    await expect(collect(root, brokenConfig("./lib/invalid.ts"))).rejects.toThrow(
      'plugin "broken" build contribution must declare at least one output',
    );
  });
});

describe("plugin reserved paths", () => {
  it("collects app outputs with the reserved paths of every framework surface", async () => {
    const root = await pluginApp({
      "lib/build.ts": `export default { outputs: [{ path: "/robots.txt", content: (ctx) => ctx.title + " " + ctx.lang }] };`,
    });
    const reserved = pluginReservedPaths({
      endpoints: context.endpoints,
      feeds: context.feeds,
      healthPaths: ["/healthz"],
      openapiFile: "openapi.json",
      pages: context.pages,
      publicFiles: ["style.css", "about/index.html", "plain.html"],
      publicPathname: (file) => publicFilePathname(file),
      site: context.site,
      writtenPaths: ["/robots.txt", "/about"],
    });
    expect(reserved.get("/")).toBe("the page /");
    expect(reserved.get("/feed.xml")).toBe("the feed /feed.xml");
    expect(reserved.get("/api/items")).toBe("the endpoint GET /api/items");
    expect(reserved.get("/healthz")).toBe("the health path /healthz");
    expect(reserved.get("/style.css")).toBe("the public file style.css");
    expect(reserved.get("/sitemap.xml")).toBe("the generated sitemap");
    expect(reserved.get("/openapi.json")).toBe("the generated OpenAPI document");
    expect(reserved.get("/robots.txt")).toBe("the generated file /robots.txt");
    expect(reserved.get("/about")).toBe("the page /about");
    const bare = pluginReservedPaths({
      endpoints: [],
      feeds: [],
      healthPaths: [],
      openapiFile: undefined,
      pages: [],
      publicFiles: [],
      publicPathname: (file) => `/${file}`,
      site: undefined,
      writtenPaths: [],
    });
    expect(bare.size).toBe(0);
    const outputs = await collectAppPluginOutputs({
      alias: frameworkAlias(frameworkEntries(), null),
      config: resolveConfig({
        openapi: { title: "API", version: "1" },
        plugins: [{ build: { module: "./lib/build.ts" }, name: "robots" }],
        site: "https://example.test",
        title: "Example",
      }),
      endpoints: context.endpoints,
      feeds: context.feeds,
      health: { livenessPath: "/healthz", readinessPath: "/readyz" },
      pages: context.pages,
      publicFiles: [],
      publicPathname: (file) => `/${file}`,
      reservedPages: context.pages,
      root,
      workDir: join(root, ".kamski"),
      writtenPaths: [],
    });
    expect(outputs).toEqual([{ content: "Example en", path: "/robots.txt", plugin: "robots" }]);
    const withoutSite = await collectAppPluginOutputs({
      alias: frameworkAlias(frameworkEntries(), null),
      config: resolveConfig({ plugins: [{ build: { module: "./lib/build.ts" }, name: "robots" }] }),
      endpoints: [],
      feeds: [],
      health: null,
      pages: [],
      publicFiles: [],
      publicPathname: (file) => `/${file}`,
      reservedPages: [],
      root,
      workDir: join(root, ".kamski"),
      writtenPaths: [],
    });
    expect(withoutSite[0]?.content).toBe("kamski app en");
  });
});

const boundaryOptions = {
  contentFile: "kamski.content.ts",
  endpointsAbsDir: "/app/endpoints",
  pluginPaths: ["/app/lib/plugin-server.ts", "/app/lib/plugin-build.ts"],
  pluginSpecifiers: ["@acme/plugin/server"],
  root: "/app",
  serverAbsDir: "/app/server",
  serverFile: "/app/kamski.server.ts",
};

function boundaryCheck(source: string): () => void {
  return () => {
    assertClientImport({
      importer: "/app/islands/Counter.tsx",
      options: boundaryOptions,
      source,
    });
  };
}

describe("plugin boundary and dev watch", () => {
  it("keeps declared plugin modules and the config file out of the browser bundle", () => {
    expect(boundaryCheck("../lib/plugin-server.ts")).toThrow("declared plugin module runs");
    expect(boundaryCheck("../lib/plugin-build")).toThrow("declared plugin module runs");
    expect(boundaryCheck("@acme/plugin/server")).toThrow("runs outside the browser");
    expect(boundaryCheck("../kamski.config.ts")).toThrow(
      "config declaration file runs at build time",
    );
    expect(boundaryCheck("../kamski.content.ts")).toThrow(
      "content declaration file runs at build time",
    );
    expect(boundaryCheck("../lib/shared.ts")).not.toThrow();
    expect(boundaryCheck("@acme/plugin/client")).not.toThrow();
  });

  it("rebuilds structurally when a declared plugin module changes", () => {
    const ctx = {
      config: resolveConfig({
        plugins: [
          {
            build: { module: "./lib/build.ts" },
            name: "ops",
            server: { module: "./lib/server.ts" },
          },
          { name: "pkg", server: { module: "@acme/pkg/server" } },
        ],
      }),
      contentDirs: [],
      root: "/app",
      vite: null,
    } as unknown as DevContext;
    expect(watchChangeKind(ctx, "change", "/app/lib/build.ts")).toBe("structural");
    expect(watchChangeKind(ctx, "change", "/app/lib/server.ts")).toBe("structural");
    expect(watchChangeKind(ctx, "change", "/app/kamski.config.ts")).toBe("structural");
  });
});
