import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  assertClientImport,
  assertClientModule,
  clientBoundaryOptions,
  type ClientBoundaryOptions,
} from "../src/build/client-boundary.ts";
import {
  appShellLines,
  backendSource,
  islandValidationLines,
  layoutLines,
  middlewareLines,
  moduleImportLines,
  moduleInitLines,
  modulesRecordLines,
} from "../src/build/generated-sources.ts";
import { staticHeadersSource } from "../src/build/headers-file.ts";
import { loaderEntrySource } from "../src/build/client-entry-sources.ts";
import { sitemapPlan } from "../src/build/sitemap.ts";
import { rewriteDevModuleImports } from "../src/dev/dev-module-rewrite.ts";

const options: ClientBoundaryOptions = {
  contentFile: "kamski.content.ts",
  endpointsAbsDir: "/app/endpoints",
  root: "/app",
  serverAbsDir: "/app/server",
  serverFile: "/app/kamski.server.ts",
};

function check(source: string, importer = "/app/routes/app.tsx"): void {
  assertClientImport({ importer, options, source });
}

describe("client boundary specifier near misses", () => {
  it("assertClientImport allows names that merely resemble server-only entry points", () => {
    for (const source of [
      "@kamski-js/backendx",
      "@kamski-js/core/nodex",
      "@kamski-js/core/sqlitex",
      "@kamski-js/frontend/nodex",
      "@kamski-js/frontend/internalx",
      "@kamski-js/x@kamski-js/backend",
      "@kamski-js/x@kamski-js/core/node",
      "@kamski-js/x@kamski-js/frontend/node",
      "@kamski-js/content/internal",
      "./x.env",
      "./.envx",
      "./.env/helper.ts",
      "./helper.ts?xraw",
      "./helper.ts?rawx",
    ]) {
      expect(() => {
        check(source);
      }).not.toThrow();
    }
  });

  it("assertClientImport rejects server-only entry points and subpaths", () => {
    for (const source of [
      "@kamski-js/backend",
      "@kamski-js/backend/ab",
      "@kamski-js/core/node/ab",
      "@kamski-js/frontend/internal",
      "@kamski-js/frontend/internal/content",
      "@kamski-js/frontend/internal/build",
      "./.env",
      "./.dev.vars.local",
      "./helper.ts?raw",
    ]) {
      expect(() => {
        check(source);
      }).toThrow("must not import");
    }
  });

  it("does not resolve bare specifiers against the importer", () => {
    expect(() => {
      check("preact", "/app/endpoints/halls.ts");
    }).not.toThrow();
  });

  it("rejects the server file under every stem extension", () => {
    for (const ext of [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs"]) {
      const opts: ClientBoundaryOptions = { ...options, serverFile: `/app/server${ext}` };
      expect(() => {
        assertClientImport({ importer: "/app/routes/app.tsx", options: opts, source: "../server" });
      }).toThrow("server declaration file");
    }
  });

  it("checks env references only in code files", async () => {
    await expect(
      assertClientModule({ code: "process.env.X", id: "/app/x.ts.bak" }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code: "process.env.X", id: "/app/x.ts?query" }),
    ).rejects.toThrow("must not read environment values");
  });
});

describe("clientBoundaryOptions paths", () => {
  it("clientBoundaryOptions starts with empty path lists and adds src and dist variants", () => {
    const plain = clientBoundaryOptions(options, []);
    expect(plain.serverOnlyPaths).toEqual([]);
    expect(plain.allowedPaths).toEqual([]);
    expect(plain.frameworkPaths).toEqual([]);
    const aliased = clientBoundaryOptions(options, [
      { find: "@kamski-js/backend", replacement: "/src/backend/index.ts" },
      { find: "@kamski-js/content/internal", replacement: "/opt/content.ts" },
    ]);
    expect(aliased.serverOnlyPaths).toEqual(["/src/backend", "/dist/backend"]);
    expect(aliased.allowedPaths).toEqual(["/opt/content.ts"]);
    expect(aliased.frameworkPaths).toEqual([]);
  });
});

describe("loader entry and sitemap plan", () => {
  it("passes the image manifest to swap navigation only when declared", () => {
    const routes = [
      { layout: "/", navigation: "spa" as const, pattern: "/app", render: "client" as const },
    ];
    const withManifest = loaderEntrySource("/fw/client.ts", {
      imageManifestFile: "/app/images.ts",
      routes,
    });
    expect(withManifest).toContain("installClientNavigation({ routes:");
    expect(withManifest).toContain(", imageManifest });");
    const without = loaderEntrySource("/fw/client.ts", { routes });
    expect(without).not.toContain("imageManifest");
  });

  it("records alternates only when a route declares them", () => {
    const plan = sitemapPlan({
      declarations: { "/a": { render: "static" }, "/b": { render: "static" } },
      i18n: undefined,
      routes: [
        { alternates: [], path: "/a", pattern: "/a" },
        { alternates: [{ locale: "ja", path: "/ja/b" }], path: "/b", pattern: "/b" },
      ],
    });
    expect(plan.paths).toEqual(["/a", "/b"]);
    expect(plan.alternatesByPath.has("/a")).toBe(false);
    expect(plan.alternatesByPath.get("/b")).toEqual([{ locale: "ja", path: "/ja/b" }]);
  });
});

describe("rewriteDevModuleImports forms", () => {
  let root = "";

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "kamski-mutation-rewrite-"));
    await Promise.all(
      ["lib/api.ts", "lib/api.ts.bak", "lib/data.unknownext"].map(async (file) => {
        await mkdir(dirname(join(root, file)), { recursive: true });
        await writeFile(join(root, file), "export {};\n");
      }),
    );
  });

  function rewrite(code: string): string {
    return rewriteDevModuleImports({ code, islandsDir: "islands", root });
  }

  it("rewrites every import form spacing", () => {
    const target = `/@fs/${root.split("\\").join("/").replace(/^\//u, "")}/lib/api.ts`;
    expect(rewrite('import { a } from"/lib/api.ts";')).toBe(`import { a } from"${target}";`);
    expect(rewrite("import { a } from '/lib/api.ts';")).toBe(`import { a } from '${target}';`);
    expect(rewrite('export  default "/lib/api.ts";')).toBe(`export  default "${target}";`);
    expect(rewrite('export default  "/lib/api.ts";')).toBe(`export default  "${target}";`);
    expect(rewrite('import("/lib/api.ts");')).toBe(`import("${target}");`);
  });

  it("leaves non-import and non-module specifiers alone", () => {
    for (const code of [
      'importx"/lib/api.ts";',
      'import(x"/lib/api.ts");',
      'import { a } from "/lib/api.ts.bak";',
      'import { a } from "/lib/data.unknownext";',
      `import { a } from "${root}/missing.ts";`,
    ]) {
      expect(rewrite(code)).toBe(code);
    }
  });
});

describe("staticHeadersSource user header detection", () => {
  it("recognizes indented declarations with spacing variants only", () => {
    const spaced = "/static/*\n  Cache-Control : public\n";
    expect(staticHeadersSource(spaced)).not.toContain("/assets/*");
    const inline = "/static/*\nfoo Cache-Control: public\n";
    expect(staticHeadersSource(inline)).toContain("/assets/*");
  });
});

describe("generated source lines", () => {
  it("emits backend, island, module, layout, middleware, and shell lines", () => {
    expect(
      backendSource({ endpointsFiles: ["a.ts"], openapi: null, pages: [{ pattern: "/" }] }),
    ).toContain("  ensurePageCacheStore();");
    expect(islandValidationLines([])).toEqual([]);
    const island = islandValidationLines(["Counter.tsx"]);
    expect(island).toContain('  ["Counter.tsx", isl0],');
    expect(island.join("\n")).toContain("must default-export the result of defineIsland(...)");
    expect(moduleInitLines()).toContain("    hasLoad = true;");
    expect(layoutLines([{ pattern: "/" }]).join("\n")).toContain(
      "must default-export a component function",
    );
    expect(middlewareLines(true).join("\n")).toContain(
      "middleware file must default-export the result of defineMiddleware",
    );
    expect(appShellLines(null)).toEqual([]);
    const shell = appShellLines("_app.tsx");
    expect(shell).toHaveLength(3);
    expect(shell[0]).toBe('if (typeof AppShell !== "function") {');
    expect(shell[1]).toContain("must default-export a component function");
    expect(shell[1]).toContain("_app.tsx");
    expect(shell[2]).toBe("}");
  });

  it("names localized markdown imports and falls back without i18n data", () => {
    const mod = {
      file: "guide.md",
      key: "/guide",
      markdown: true,
      markdownFiles: { "en-US": "guide.en.md" },
    };
    const imports = moduleImportLines({ modules: [mod], root: "/app", routesDir: "routes" });
    expect(imports[0]).toContain("import mdSrc0_en_US from");
    const record = modulesRecordLines([mod]);
    expect(record.join("\n")).toContain('"/guide": markdownRoute(mdSrc0, "guide.md"),');
    const localized = modulesRecordLines([
      { ...mod, markdownI18n: { defaultLocale: "en-US", missingContent: "fallback" as const } },
    ]);
    expect(localized.join("\n")).toContain("source: mdSrc0_en_US");
  });
});
