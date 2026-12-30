import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildRuntimeApp, createRuntimeHandler } from "@kamski-js/frontend/internal";
import { buildApp } from "./build/build.ts";
import { startDevServer } from "./dev/dev.ts";
import { copyFixture } from "./fixture.test-helpers.ts";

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
    expect(result.written).toContain("dist/robots.txt");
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

describe("plugin dev server", () => {
  it("serves plugin build outputs and server middleware in dev", async () => {
    const app = await copyFixture("mini-plain");
    await mkdir(join(app, "lib"), { recursive: true });
    await mkdir(join(app, "routes/blog"), { recursive: true });
    await mkdir(join(app, "messages"), { recursive: true });
    await mkdir(join(app, "public"), { recursive: true });
    await writeFile(join(app, "public/style.css"), "body {}\n");
    await writeFile(join(app, "messages/en.ts"), "export default {};\n");
    await writeFile(join(app, "messages/ja.ts"), "export default {};\n");
    await writeFile(
      join(app, "kamski.config.ts"),
      `
        import { defineConfig } from "@kamski-js/frontend";
        export default defineConfig({
          site: "https://example.test",
          i18n: { locales: ["en", "ja"], prefixDefaultLocale: false },
          plugins: [{
            name: "ops",
            build: { module: "./lib/build.ts" },
            server: { module: "./lib/server.ts" },
          }],
        });
      `,
    );
    await writeFile(
      join(app, "lib/build.ts"),
      `export default { outputs: [{ path: "/pages.txt", content: (ctx) => ctx.pages.join("\\n") + "\\n" }] };`,
    );
    await writeFile(
      join(app, "lib/server.ts"),
      `
        import { defineMiddleware, defineServerPlugin } from "@kamski-js/frontend";
        export default defineServerPlugin({
          middleware: defineMiddleware(async (_request, next) => {
            const response = await next();
            response.headers.set("x-ops", "dev");
            return response;
          }),
        });
      `,
    );
    await writeFile(
      join(app, "routes/live.tsx"),
      `
        import { definePage } from "@kamski-js/frontend";
        export const page = definePage({ render: "server" });
        export default function Live() {
          return <p>live</p>;
        }
      `,
    );
    await writeFile(
      join(app, "routes/hidden.tsx"),
      `
        import { definePage } from "@kamski-js/frontend";
        export const page = definePage({ render: "static", sitemap: false });
        export default function Hidden() {
          return <p>hidden</p>;
        }
      `,
    );
    await writeFile(
      join(app, "routes/blog/[slug].tsx"),
      `
        import { definePage } from "@kamski-js/frontend";
        import { v } from "@kamski-js/validation";
        export const page = definePage({
          params: v.object({ slug: v.string() }),
          render: "static",
          getStaticPaths: () => [{ params: { slug: "hello" } }],
        });
        export default function Post(props: { params: { slug: string } }) {
          return <p>post {props.params.slug}</p>;
        }
      `,
    );
    await mkdir(join(app, "feeds"), { recursive: true });
    await writeFile(
      join(app, "feeds/blog.ts"),
      `
        import { defineFeed } from "@kamski-js/frontend";
        export default defineFeed(
          {
            description: "plugin dev posts",
            language: "en",
            link: "https://example.com",
            path: "/blog.xml",
            title: "plugin dev blog",
          },
          async () => {
            await Promise.resolve();
            return [{ link: "/blog/hello", title: "hello" }];
          },
        );
      `,
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const base = `http://127.0.0.1:${server.port}`,
        pages = await fetch(`${base}/pages.txt`),
        home = await fetch(`${base}/`);
      const pagesText = await pages.text();
      expect(pages.status, pagesText).toBe(200);
      expect(pagesText).toBe("/\n/blog/hello\n/ja\n/ja/blog/hello\n");
      expect(home.headers.get("x-ops")).toBe("dev");
    } finally {
      await server.close();
    }
  }, 60_000);
});
