import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildRuntimeApp, createRuntimeHandler } from "@kamski-js/frontend/internal";
import { buildApp } from "../src/build/build.ts";
import { copyFixture } from "./fixture-helpers.ts";

describe("plugin app build", () => {
  it("writes build outputs and composes server middleware and hooks in declaration order", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "lib"), { recursive: true });
    await writeFile(
      join(app, "routes/index.tsx"),
      `
        import { definePage } from "@kamski-js/frontend";
        export const page = definePage({ render: "server" });
        export default function Plain() {
          return <p>plain page</p>;
        }
      `,
    );
    await writeFile(
      join(app, "kamski.config.ts"),
      `
        import { defineConfig, definePlugin } from "@kamski-js/frontend";
        export default defineConfig({
          site: "https://example.test",
          plugins: [
            definePlugin({
              name: "ops",
              build: { module: "./lib/ops-build.ts", options: { disallow: "/private" } },
              server: { module: "./lib/ops-server.ts", options: { header: "x-ops" } },
            }),
          ],
        });
      `,
    );
    await writeFile(
      join(app, "lib/ops-build.ts"),
      `
        import { defineBuildPlugin } from "@kamski-js/frontend";
        export default defineBuildPlugin((options) => ({
          outputs: [{
            path: "/robots.txt",
            content: (ctx) => "Sitemap: " + ctx.site + "/sitemap.xml\\nDisallow: " + options.disallow + "\\n",
          }],
        }));
      `,
    );
    await writeFile(
      join(app, "lib/ops-server.ts"),
      `
        import { defineMiddleware, defineServerPlugin } from "@kamski-js/frontend";
        export default defineServerPlugin((options) => ({
          hooks: { onResponse: () => { globalThis.kamskiPluginHooks = [...(globalThis.kamskiPluginHooks ?? []), "plugin"]; } },
          middleware: defineMiddleware(async (_request, next) => {
            const response = await next();
            response.headers.set(options.header, "on");
            response.headers.set("x-order", (response.headers.get("x-order") ?? "") + "plugin>");
            return response;
          }),
        }));
      `,
    );
    await writeFile(
      join(app, "routes/_middleware.ts"),
      `
        import { defineMiddleware } from "@kamski-js/frontend";
        export default defineMiddleware(async (_request, next) => {
          const response = await next();
          response.headers.set("x-order", (response.headers.get("x-order") ?? "") + "app");
          return response;
        });
      `,
    );
    await writeFile(
      join(app, "kamski.server.ts"),
      `
        import { defineServer } from "@kamski-js/frontend";
        export default defineServer({
          createCtx: () => ({}),
          hooks: { onResponse: () => { globalThis.kamskiPluginHooks = [...(globalThis.kamskiPluginHooks ?? []), "app"]; } },
        });
      `,
    );
    const result = await buildApp(app);
    expect(result.pluginPaths).toEqual(["/robots.txt"]);
    expect(result.written).toContain(join("dist", "robots.txt"));
    await expect(readFile(join(app, "dist/robots.txt"), "utf8")).resolves.toBe(
      "Sitemap: https://example.test/sitemap.xml\nDisallow: /private\n",
    );
    const { runtimeApp } = await buildRuntimeApp(app);
    const handler = createRuntimeHandler(runtimeApp, async () => null);
    const response = await handler(new Request("https://example.test/"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-ops")).toBe("on");
    expect(response.headers.get("x-order")).toBe("appplugin>");
    expect((globalThis as { kamskiPluginHooks?: string[] }).kamskiPluginHooks).toEqual([
      "plugin",
      "app",
    ]);
  }, 60_000);

  it("rejects a build output that shadows a public file", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "lib"), { recursive: true });
    await mkdir(join(app, "public"), { recursive: true });
    await writeFile(join(app, "public/robots.txt"), "public\n");
    await writeFile(
      join(app, "kamski.config.ts"),
      `
        import { defineConfig } from "@kamski-js/frontend";
        export default defineConfig({
          plugins: [{ name: "robots", build: { module: "./lib/build.ts" } }],
        });
      `,
    );
    await writeFile(
      join(app, "lib/build.ts"),
      `export default { outputs: [{ path: "/robots.txt", content: "plugin\\n" }] };`,
    );
    await expect(buildApp(app)).rejects.toThrow(
      'plugin "robots" build output /robots.txt conflicts with the public file robots.txt',
    );
  }, 60_000);
});
