import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "./build/build.ts";
import { scanFiles } from "./build/build-helpers.ts";
import { loadAppConfig } from "./build/prepare-build.ts";
import {
  buildRouteManifest,
  resolveConfig,
  type ServerEntryModule,
} from "@kamski-js/frontend/internal";
import { collectBackendInputs } from "./build/backend-inputs.ts";
import { frameworkBackendPaths, frameworkDir } from "./build/framework-paths.ts";
import { createWorker, type WorkerAssets } from "@kamski-js/frontend/cloudflare";

import { copyFixture, here } from "./fixture.test-helpers.ts";

const miniFull = join(here, "fixtures", "mini-full");
const miniPlain = join(here, "fixtures", "mini-plain");

describe("frameworkDir", () => {
  it("finds the frontend package beside the cli package", async () => {
    const base = await mkdtemp(join(tmpdir(), "kamski-dir-src-")),
      frontend = join(base, "packages", "frontend"),
      nested = join(base, "packages", "cli", "src", "build");
    await mkdir(join(frontend, "src"), { recursive: true });
    await writeFile(join(frontend, "package.json"), "{}");
    await writeFile(join(frontend, "src", "index.ts"), "");
    await mkdir(nested, { recursive: true });
    expect(frameworkDir(nested)).toBe(join(frontend, "src"));
  });

  it("finds the installed frontend package under node_modules", async () => {
    const base = await mkdtemp(join(tmpdir(), "kamski-dir-dist-")),
      frontend = join(base, "node_modules", "@kamski-js", "frontend"),
      nested = join(base, "node_modules", "@kamski-js", "cli", "dist", "build");
    await mkdir(join(frontend, "dist"), { recursive: true });
    await writeFile(join(frontend, "package.json"), "{}");
    await writeFile(join(frontend, "dist", "index.js"), "");
    await mkdir(nested, { recursive: true });
    expect(frameworkDir(nested)).toBe(join(frontend, "dist"));
  });

  it("returns the start directory when no framework root is found", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-dir-none-"));
    const nested = join(root, "a", "b", "c", "d", "e");
    await mkdir(nested, { recursive: true });
    expect(frameworkDir(nested)).toBe(nested);
  });
});

describe("frameworkBackendPaths", () => {
  it("finds the monorepo src layout when no dist is present", async () => {
    const base = await mkdtemp(join(tmpdir(), "kamski-be-"));
    const hereDir = join(base, "packages", "cli", "src", "build");
    const backend = join(base, "packages", "backend");
    await mkdir(join(backend, "src"), { recursive: true });
    await writeFile(join(backend, "package.json"), "{}");
    await writeFile(join(backend, "src", "index.ts"), "");
    await writeFile(join(backend, "src", "internal.ts"), "");
    const found = frameworkBackendPaths(hereDir);
    expect(found?.internal).toBe(join(backend, "src", "internal.ts"));
    expect(found?.index).toBe(join(backend, "src", "index.ts"));
  });

  it("falls back to the dist layout in the installed @kamski-js/backend layout", async () => {
    const base = await mkdtemp(join(tmpdir(), "kamski-be-"));
    const hereDir = join(base, "node_modules", "@kamski-js", "cli", "dist");
    const backend = join(base, "node_modules", "@kamski-js", "backend");
    await mkdir(join(backend, "dist"), { recursive: true });
    await writeFile(join(backend, "package.json"), "{}");
    await writeFile(join(backend, "dist", "index.js"), "");
    await writeFile(join(backend, "dist", "internal.js"), "");
    const found = frameworkBackendPaths(hereDir);
    expect(found?.internal).toBe(join(backend, "dist", "internal.js"));
    expect(found?.index).toBe(join(backend, "dist", "index.js"));
  });

  it("returns null when no backend package exists in either layout", async () => {
    const base = await mkdtemp(join(tmpdir(), "kamski-be-"));
    expect(frameworkBackendPaths(join(base, "a", "b", "c"))).toBeNull();
  });
});

describe("collectBackendInputs", () => {
  it("collects endpoint files and the server file", async () => {
    const inputs = await collectBackendInputs(miniFull, resolveConfig({}));
    expect(inputs.endpointsFiles).toEqual(["echo.ts", "health.ts", "me.ts"]);
    expect(inputs.backend).not.toBeNull();
    expect(inputs.serverFile).toBe(join(miniFull, "kamski.server.ts"));
  });

  it("returns an empty set for an app without endpoints or a server file", async () => {
    const inputs = await collectBackendInputs(miniPlain, resolveConfig({}));
    expect(inputs.endpointsFiles).toEqual([]);
    expect(inputs.backend).toBeNull();
    expect(inputs.serverFile).toBeNull();
  });

  it("fails explicitly when endpoints exist but the backend cannot be located", async () => {
    const nowhere = join(tmpdir(), "kamski-no-backend-here", "a", "b");
    await expect(collectBackendInputs(miniFull, resolveConfig({}), nowhere)).rejects.toThrow(
      "the app declares endpoints and @kamski-js/backend is not installed",
    );
  });
});

describe("buildApp integrated app (endpoints + load + ctx)", () => {
  it("builds static pages through load, lists endpoints, and generates the Workers output", async () => {
    const app = await copyFixture("mini-full");
    const result = await buildApp(app);
    expect(result.endpoints).toEqual([
      {
        file: "health.ts",
        method: "GET",
        path: "/api/health",
        rateLimitRejectsMissingIp: false,
        transport: ["fetch"],
      },
      {
        file: "me.ts",
        method: "GET",
        path: "/api/me",
        rateLimitRejectsMissingIp: false,
        transport: ["fetch"],
      },
      {
        file: "echo.ts",
        method: "POST",
        path: "/api/echo",
        rateLimitRejectsMissingIp: false,
        transport: ["fetch"],
      },
    ]);
    expect(result.skipped.toSorted()).toEqual(["/hidden", "/old", "/users/[id]"]);
    expect(result.notes).toContain(
      "load for /old returned a redirect; redirects cannot be represented in static output, so the page was skipped",
    );
    expect(result.notes).toContain(
      "load for /hidden returned notFound(); the page was skipped in static output",
    );
    expect(existsSync(join(app, ".kamski", "internal", "cloudflare", "worker.ts"))).toBe(true);
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("full home: hello from ctx");
    const clientModule = await readFile(join(app, ".kamski", "client.ts"), "utf8");
    expect(clientModule).toContain('"POST /api/echo": typeof endpoint0;');
    expect(clientModule).toContain('"GET /api/health": typeof endpoint1;');
    expect(clientModule).toContain("createApiClient<EndpointMap>");
  }, 60_000);

  it("serves endpoints and runtime load pages through the worker adapter, with env passed to createCtx on the first bind only", async () => {
    const app = await copyFixture("mini-full");
    await buildApp(app);
    const config = await loadAppConfig(app);
    const manifest = buildRouteManifest(await scanFiles(join(app, config.routesDir)));
    const entry = (await import(
      `${pathToFileURL(join(app, ".kamski", "internal", "server", "entry-server.js")).href}?worker=1`
    )) as ServerEntryModule;
    const worker = createWorker({
      config,
      entry,
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      pages: manifest.routes.map((route) => route.pattern),
    });
    const assets: WorkerAssets = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname.slice(1);
        const body = await readFile(join(app, "dist", path)).catch(() => null);
        return body === null
          ? new Response("asset not found", { status: 404 })
          : new Response(body, { status: 200 });
      },
    };
    const health = await worker.fetch(new Request("http://localhost/api/health"), {
      ASSETS: assets,
      GREETING: "hello from worker env",
    });
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ greeting: "hello from worker env", status: "ok" });
    const again = await worker.fetch(new Request("http://localhost/api/health"), {
      ASSETS: assets,
      GREETING: "changed",
    });
    expect(await again.json()).toEqual({ greeting: "hello from worker env", status: "ok" });
    const user = await worker.fetch(new Request("http://localhost/users/7"), {
      ASSETS: assets,
      GREETING: "hello from worker env",
    });
    expect(user.status).toBe(200);
    expect(await user.text()).toContain("full user 7 name Ada");
    const home = await worker.fetch(new Request("http://localhost/"), {
      ASSETS: assets,
      GREETING: "hello from worker env",
    });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("full home: hello from ctx");
  }, 60_000);

  it("rejects a page pattern that overlaps a GET endpoint path", async () => {
    const app = await copyFixture("mini-full");
    await writeFile(
      join(app, "routes", "about.tsx"),
      "export default function About() { return <p>about page</p>; }\n",
    );
    await writeFile(
      join(app, "endpoints", "about.ts"),
      [
        'import { defineEndpoint } from "@kamski-js/backend";',
        'import { v } from "@kamski-js/validation";',
        "",
        "export default defineEndpoint(",
        '  { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/about" },',
        "  () => ({ ok: true }),",
        ");",
        "",
      ].join("\n"),
    );
    await expect(buildApp(app)).rejects.toThrow(
      "route conflict: page /about overlaps endpoint GET /about",
    );
  }, 60_000);
});

describe("buildApp getStaticPaths ctx", () => {
  it("enumerates dynamic paths from the same ctx that load reads", async () => {
    const app = await copyFixture("mini-static-ctx");
    const result = await buildApp(app);
    expect(result.skipped).toEqual([]);
    const ada = await readFile(join(app, "dist", "ada", "index.html"), "utf8");
    expect(ada).toContain("member ada");
    const grace = await readFile(join(app, "dist", "grace", "index.html"), "utf8");
    expect(grace).toContain("member grace");
  }, 60_000);
});

describe("buildApp error pages", () => {
  it("writes the custom _404 and _500 pages as 404.html and 500.html", async () => {
    const app = await copyFixture("mini-error");
    const result = await buildApp(app);
    expect(result.written).toContain("dist/404.html");
    expect(result.written).toContain("dist/500.html");
    const errorPage = await readFile(join(app, "dist", "500.html"), "utf8");
    expect(errorPage).toContain("mini-error custom 500");
    const notfoundPage = await readFile(join(app, "dist", "404.html"), "utf8");
    expect(notfoundPage).toContain("mini-error custom 404");
  }, 60_000);
});

describe("buildApp openapi output", () => {
  it("writes dist/openapi.json generated from the declarations when enabled", async () => {
    const app = await copyFixture("mini-openapi");
    const result = await buildApp(app);
    expect(result.written).toContain("dist/openapi.json");
    const doc = JSON.parse(await readFile(join(app, "dist", "openapi.json"), "utf8")) as {
      info: { title: string; version: string };
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toEqual({ title: "mini-openapi", version: "0.1.0" });
    expect(Object.keys(doc.paths)).toEqual(["/api/health"]);
  }, 60_000);

  it("notes the skip when openapi is enabled but the app has no endpoints", async () => {
    const app = await copyFixture("mini-openapi-plain");
    const result = await buildApp(app);
    expect(result.written).not.toContain("dist/openapi.json");
    expect(result.notes).toContain("openapi output was skipped: the app has no endpoints");
    expect(existsSync(join(app, "dist", "openapi.json"))).toBe(false);
  }, 60_000);
});

describe("buildApp render declaration errors", () => {
  it("rejects getStaticPaths on a server-rendered page", async () => {
    const app = await copyFixture("mini-server-paths");
    await expect(buildApp(app)).rejects.toThrow(
      'exports getStaticPaths but declares render "server"',
    );
  }, 60_000);

  it("rejects cache on a static page", async () => {
    const app = await copyFixture("mini-static-cache");
    await expect(buildApp(app)).rejects.toThrow("declares cache but does not render on the server");
  }, 60_000);

  it("rejects a public file served at the path of a server-rendered page", async () => {
    const app = await copyFixture("mini-public-server");
    await expect(buildApp(app)).rejects.toThrow("public file live.html is served at /live");
  }, 60_000);
});

describe("buildApp site declaration", () => {
  it("passes the declared site to createCtx and prefers the declared override env", async () => {
    const app = await copyFixture("mini-full");
    await writeFile(
      join(app, "kamski.config.ts"),
      [
        'import { defineConfig } from "@kamski-js/frontend";',
        "",
        'export default defineConfig({ site: "https://example.com", siteOverrideEnv: "MINI_SITE_URL", title: "mini-full" });',
        "",
      ].join("\n"),
    );
    await writeFile(
      join(app, "kamski.server.ts"),
      [
        'import { defineServer, type ServerContext } from "@kamski-js/frontend";',
        "",
        "export interface AppCtx {",
        "  greeting: string;",
        "  token: string;",
        "  users: Map<string, { id: string; name: string }>;",
        "}",
        "",
        "export function createCtx(_env: unknown, server?: ServerContext): AppCtx {",
        "  return {",
        '    greeting: server?.site ?? "no site",',
        '    token: "mini-token",',
        '    users: new Map([["7", { id: "7", name: "Ada" }]]),',
        "  };",
        "}",
        "",
        "export default defineServer<AppCtx>({ createCtx });",
        "",
      ].join("\n"),
    );
    await buildApp(app);
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("full home: https://example.com");
    const config = await loadAppConfig(app);
    const manifest = buildRouteManifest(await scanFiles(join(app, config.routesDir)));
    const entry = (await import(
      `${pathToFileURL(join(app, ".kamski", "internal", "server", "entry-server.js")).href}?site=1`
    )) as ServerEntryModule;
    const worker = createWorker({
      config,
      entry,
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      pages: manifest.routes.map((route) => route.pattern),
    });
    const assets: WorkerAssets = {
      fetch: async () => new Response("asset not found", { status: 404 }),
    };
    const health = await worker.fetch(new Request("http://localhost/api/health"), {
      ASSETS: assets,
      MINI_SITE_URL: "https://preview.example/",
    });
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      greeting: "https://preview.example",
      status: "ok",
    });
  }, 60_000);
});
