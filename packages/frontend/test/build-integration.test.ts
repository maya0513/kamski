import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build.ts";
import { collectBackendInputs, frameworkBackendPaths } from "../src/backend-inputs.ts";
import { resolveConfig } from "../src/config.ts";

const here = import.meta.dirname;
const miniFull = join(here, "fixtures", "mini-full");
const miniPlain = join(here, "fixtures", "mini-plain");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("frameworkBackendPaths", () => {
  it("prefers the monorepo src layout", async () => {
    const base = await mkdtemp(join(tmpdir(), "kamski-be-"));
    const hereDir = join(base, "packages", "frontend", "src");
    const backendSrc = join(base, "packages", "backend", "src");
    await mkdir(backendSrc, { recursive: true });
    await writeFile(join(backendSrc, "route-table.ts"), "");
    const found = frameworkBackendPaths(hereDir);
    expect(found?.routeTable).toBe(join(base, "packages", "backend", "src", "route-table.ts"));
    expect(found?.dispatch).toBe(join(base, "packages", "backend", "src", "dispatch.ts"));
    expect(found?.index).toBe(join(base, "packages", "backend", "src", "index.ts"));
  });

  it("falls back to the dist layout in the installed @kamski-js/backend layout", async () => {
    const base = await mkdtemp(join(tmpdir(), "kamski-be-"));
    const hereDir = join(base, "node_modules", "@kamski-js", "frontend", "dist");
    const backendDist = join(base, "node_modules", "@kamski-js", "backend", "dist");
    await mkdir(backendDist, { recursive: true });
    await writeFile(join(backendDist, "route-table.js"), "");
    const found = frameworkBackendPaths(hereDir);
    expect(found?.routeTable).toBe(join(backendDist, "route-table.js"));
    expect(found?.index).toBe(join(backendDist, "index.js"));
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
      "endpoints require @kamski-js/backend, but the backend package could not be located",
    );
  });
});

describe("buildApp integrated app (endpoints + load + ctx)", () => {
  it("builds static pages through load, lists endpoints, and skips Workers output with a note", async () => {
    const app = await copyFixture(miniFull);
    const result = await buildApp(app);
    expect(result.endpoints).toEqual([
      { file: "health.ts", method: "GET", path: "/api/health" },
      { file: "me.ts", method: "GET", path: "/api/me" },
      { file: "echo.ts", method: "POST", path: "/api/echo" },
    ]);
    expect(result.skipped.toSorted()).toEqual(["/hidden", "/old", "/users/[id]"]);
    expect(result.notes).toContain(
      "load for /old returned a redirect to /; redirects cannot be represented in static output, so the page was skipped",
    );
    expect(result.notes).toContain(
      "load for /hidden returned notFound(); the page was skipped in static output",
    );
    expect(result.notes).toContain(
      "cloudflare output was skipped: apps using endpoints or load are not supported on Cloudflare Workers yet (Node only)",
    );
    expect(existsSync(join(app, ".kamski", "cloudflare", "worker.ts"))).toBe(false);
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("full home: hello from ctx");
    const clientModule = await readFile(join(app, ".kamski", "client.ts"), "utf8");
    expect(clientModule).toContain('"POST /api/echo": typeof endpoint0;');
    expect(clientModule).toContain('"GET /api/health": typeof endpoint1;');
    expect(clientModule).toContain("createApiClient<EndpointMap>");
  }, 60_000);

  it("rejects a page pattern that overlaps a GET endpoint path", async () => {
    const app = await copyFixture(miniFull);
    await writeFile(
      join(app, "routes", "about.tsx"),
      "export default function About() { return <p>about page</p>; }\n",
    );
    await writeFile(
      join(app, "endpoints", "about.ts"),
      [
        'import { endpoint, v } from "@kamski-js/backend";',
        "",
        "export default endpoint(",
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

describe("buildApp error pages", () => {
  it("writes the custom _404 and _500 pages as 404.html and 500.html", async () => {
    const app = await copyFixture(join(here, "fixtures", "mini-error"));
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
    const app = await copyFixture(join(here, "fixtures", "mini-openapi"));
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
    const app = await copyFixture(join(here, "fixtures", "mini-openapi-plain"));
    const result = await buildApp(app);
    expect(result.written).not.toContain("dist/openapi.json");
    expect(result.notes).toContain("openapi output was skipped: the app has no endpoints");
    expect(existsSync(join(app, "dist", "openapi.json"))).toBe(false);
  }, 60_000);
});
