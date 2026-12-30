import { mkdtemp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { childNodes } from "./build/ast-node.ts";
import { copyPublicFiles, scanFiles, writeOpenApiDocument } from "./build/build-helpers.ts";
import { clientLoaderPlan } from "./build/client-assets.ts";
import { assertClientImport, clientBoundaryOptions } from "./build/client-boundary.ts";
import { assertClientModule } from "./build/client-module-check.ts";
import { bodyLimitNotes, clientModuleSource } from "./build/client-module.ts";
import {
  cloudflareWorkerDeclaration,
  cronSchedulesOf,
  deadLetterQueueName,
  jobsQueueDeclarationOf,
  workerEntrySource,
} from "./build/cloudflare-sources.ts";
import { loaderEntrySource, routeTypesSource } from "./build/entry-sources.ts";
import { frameworkDir } from "./build/framework-paths.ts";
import { assertGeneratedImportName } from "./build/generated-imports.ts";
import { listBundleFiles } from "./build/server-bundle.ts";
import { scanFilesRecursive } from "./build/shared.ts";
import { appWith } from "./fixture.test-helpers.ts";
import { boundaryOptions } from "./boundary.test-helpers.ts";

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kamski-edges-"));
}

describe("build edge branches", () => {
  it("walks ast children past non-node array entries", () => {
    expect(
      childNodes({ items: [1, null, { type: "Identifier" }], type: "Program" }).map(
        (node) => node.type,
      ),
    ).toEqual(["Identifier"]);
  });

  it("scans past symlinks and dedupes recorded public files", async () => {
    const root = await appWith({ "public/a.txt": "a", "scan/b.txt": "b" });
    await symlink(join(root, "scan", "b.txt"), join(root, "scan", "link.txt"));
    expect(await scanFiles(join(root, "scan"))).toEqual(["b.txt"]);
    expect(await scanFilesRecursive(join(root, "scan"))).toEqual(["b.txt"]);
    expect(await listBundleFiles(join(root, "scan"))).toEqual(["b.txt"]);
    const written = ["dist/a.txt"];
    await copyPublicFiles({
      files: ["a.txt"],
      outDir: join(root, "dist"),
      publicDir: "public",
      root,
      written,
    });
    expect(written).toEqual(["dist/a.txt"]);
  });

  it("records the openapi file name when the output directory is outside the root", async () => {
    const root = await tempRoot();
    const written: string[] = [];
    await writeOpenApiDocument({
      document: { openapi: "3.1.0" },
      file: undefined,
      notes: [],
      outDir: join(root, "outside"),
      root: join(root, "app"),
      written,
    });
    expect(written).toEqual(["openapi.json"]);
  });
});

describe("build edge branches 2", () => {
  it("rejects a page without a declaration and defaults the island count", () => {
    const config = resolveConfig();
    expect(() =>
      clientLoaderPlan({
        config,
        declarations: {},
        layouts: [],
        pages: [{ file: "index.tsx", pattern: "/" }],
      }),
    ).toThrow("missing page declaration for /");
    expect(
      clientLoaderPlan({
        config,
        declarations: { "/": { render: "static" } },
        layouts: [],
        pages: [{ file: "index.tsx", pattern: "/" }],
      }).needsLoader,
    ).toBe(false);
    expect(
      clientLoaderPlan({
        config,
        declarations: { "/app": { prefetch: { freshFor: "30s", on: "intent" }, render: "client" } },
        layouts: [],
        pages: [{ file: "app.tsx", pattern: "/app" }],
      }).loader.routes[0]?.prefetch,
    ).toEqual({ freshFor: "30s", on: "intent" });
  });

  it("checks framework paths for unknown packages and bare node_modules specifiers", () => {
    expect(() => {
      assertClientImport({
        importer: "/app/routes/app.tsx",
        options: boundaryOptions,
        source: "/app/node_modules/@kamski-js/unknown/dist/index.js",
      });
    }).not.toThrow();
    expect(() => {
      assertClientImport({
        importer: "/app/routes/app.tsx",
        options: boundaryOptions,
        source: "node_modules/@kamski-js/auth/dist/index.js",
      });
    }).toThrow("server-only entry point");
    const options = clientBoundaryOptions(boundaryOptions, [
      { find: "preact", replacement: "/app/node_modules/preact/dist/preact.js" },
      { find: "@kamski-js/auth", replacement: "auth.js" },
    ]);
    expect(options.serverOnlyPaths).toContain("auth.js");
  });

  it("rejects private members, string-key destructuring, and global eval reads", async () => {
    await expect(
      assertClientModule({
        code: "class Box { #value = 1; read() { return this.#value; } }",
        id: "/app/box.ts",
      }),
    ).resolves.toBeUndefined();
    await expect(
      assertClientModule({ code: 'const { "env": values } = process;', id: "/app/x.ts" }),
    ).rejects.toThrow("must not read environment values");
    await expect(
      assertClientModule({ code: "export const run = globalThis.eval;", id: "/app/x.ts" }),
    ).rejects.toThrow("must not generate code at runtime (eval");
  });
});

describe("build edge branches 3", () => {
  it("derives body fields and file bytes through nested descriptions", () => {
    const declaration = {
      auth: { kind: "public" },
      body: {
        description: {
          kind: "object",
          shape: {
            avatar: { format: "binary", kind: "string" },
            bio: { inner: { kind: "string" }, kind: "optional" },
            broken: { inner: { kind: "object" }, kind: "optional" },
            tags: { item: { kind: "object" }, kind: "array" },
          },
        },
        kind: "multipart",
      },
      cors: null,
      errors: [],
      idempotency: null,
      input: { headers: null, params: null, query: null },
      method: "POST",
      output: { description: null, kind: "json" },
      path: "/api/profile",
      rateLimits: [],
      responseHeaders: {},
      status: 200,
      webhook: null,
    } as never;
    const profileSource = clientModuleSource({
      endpoints: [{ absPath: "/app/endpoints/profile.ts", declaration }],
    });
    expect(profileSource).toContain('"broken":{"kind":"object","required":false}');
    expect(profileSource).toContain('"tags":{"kind":"object","required":true,"array":true}');
    for (const shape of [
      { field: { inner: 42, kind: "optional" } },
      { field: { item: 42, kind: "array" } },
    ]) {
      const broken = {
        ...(declaration as Record<string, unknown>),
        body: { description: { kind: "object", shape }, kind: "json" },
      } as never;
      expect(
        clientModuleSource({
          endpoints: [{ absPath: "/app/endpoints/broken.ts", declaration: broken }],
        }),
      ).toContain("formUnavailable: true");
    }
    const withShape = (shape: Record<string, unknown>) =>
      ({
        csrfCookieName: null,
        declaration: {
          ...(declaration as Record<string, unknown>),
          body: { description: { kind: "object", shape }, kind: "multipart" },
        },
        file: "profile.ts",
      }) as never;
    expect(
      bodyLimitNotes(
        [
          withShape({ files: { item: { kind: "file", maxSize: 10 }, kind: "array" } }),
          withShape({ file: { inner: { kind: "file", maxSize: 10 }, kind: "optional" } }),
          withShape({
            file: { kind: "union", options: [{ kind: "file", maxSize: 10 }, { kind: "string" }] },
          }),
          withShape({ file: { kind: "union", options: "nope" } }),
        ],
        10,
      ),
    ).toHaveLength(3);
    const scalar = {
      ...(declaration as Record<string, unknown>),
      body: {
        description: {
          kind: "object",
          shape: {
            avatar: { format: "binary", kind: "string" },
            bio: { inner: { kind: "string" }, kind: "optional" },
            nested: { kind: "union" },
          },
        },
        kind: "json",
      },
    } as never;
    expect(
      clientModuleSource({ endpoints: [{ absPath: "/app/endpoints/x.ts", declaration: scalar }] }),
    ).toContain('"nested":{"kind":"union","required":true}');
    const plain = {
      ...(declaration as Record<string, unknown>),
      body: {
        description: {
          kind: "object",
          shape: {
            avatar: { format: "binary", kind: "string" },
            bio: { inner: { kind: "string" }, kind: "optional" },
            plain: { kind: "string" },
          },
        },
        kind: "multipart",
      },
    } as never;
    const source = clientModuleSource({
      endpoints: [{ absPath: "/app/endpoints/y.ts", declaration: plain }],
    });
    expect(source).toContain('"format":"binary"');
    expect(source).toContain('"required":false');
    const invalid = {
      ...(declaration as Record<string, unknown>),
      body: {
        description: { kind: "object", shape: { field: 42 } },
        kind: "json",
      },
    } as never;
    expect(
      clientModuleSource({ endpoints: [{ absPath: "/app/endpoints/z.ts", declaration: invalid }] }),
    ).toContain("formUnavailable: true");
  });
});

describe("build edge branches 5", () => {
  it("normalizes cloudflare queue and cron declarations", () => {
    expect(
      jobsQueueDeclarationOf({
        maxAttempts: (name: string) => (name === "a" ? 3 : "many"),
        names: ["a", 42, "b"],
        queue: { workers: { binding: 42, consumer: "nope", transport: "cloudflare" } },
      }),
    ).toMatchObject({ binding: "JOBS", deadLetterBinding: "JOBS_DLQ", maxAttempts: 3 });
    expect(
      jobsQueueDeclarationOf({
        queue: {
          workers: { consumer: { deadLetterQueue: false }, transport: "cloudflare" },
        },
      }),
    ).toMatchObject({ deadLetterBinding: null });
    expect(
      jobsQueueDeclarationOf({
        queue: {
          workers: { consumer: { deadLetterQueue: "dlq" }, transport: "cloudflare" },
        },
      })?.consumer.deadLetterQueue,
    ).toBe("dlq");
    expect(cronSchedulesOf({ schedules: [{ cron: "0 0 * * *" }, { cron: 42 }, "nope"] })).toEqual([
      "0 0 * * *",
    ]);
    const declaration = cloudflareWorkerDeclaration({
      name: "app",
      schedules: ["bad cron", "0 0 * * *", "0 0 * * MON", "0 0 * * 1", "0 0 * * 1-3"],
    });
    expect(declaration.crons).toEqual([
      "bad cron",
      "0 0 * * *",
      "0 0 * * MON",
      "0 0 * * 2",
      "0 0 * * 2,3,4",
    ]);
    expect(
      deadLetterQueueName({
        ...declaration,
        jobsQueue: {
          binding: "JOBS",
          consumer: {
            batchSize: null,
            batchTimeoutMs: null,
            deadLetterQueue: null,
            maxConcurrency: null,
          },
          deadLetterBinding: null,
          maxAttempts: 1,
        },
      }),
    ).toBeNull();
    expect(
      workerEntrySource({
        config: {} as never,
        frameworkCloudflare: "/fw/cloudflare.ts",
        hasError: false,
        hasNotfound: false,
        pages: [],
      }),
    ).toContain("config: {}");
  });

  it("generates loader and route types for script entries and empty localized routes", () => {
    expect(loaderEntrySource("/app/client/client.js")).toContain("islands.js");
    expect(
      routeTypesSource({
        i18n: { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false },
        pages: [],
      }),
    ).toContain("LocalizedRoutePath = never");
  });
});

describe("build edge branches 4", () => {
  it("returns the start directory when a package has no entry layout", async () => {
    const root = await appWith({ "frontend/package.json": "{}" });
    expect(frameworkDir(root)).toBe(root);
  });

  it("rejects imports of the generated directory itself", () => {
    expect(() => {
      assertGeneratedImportName({
        importer: "/app/routes/index.tsx",
        root: "/app",
        source: "/app/.kamski",
      });
    }).toThrow("framework-owned generated directory");
  });
});
