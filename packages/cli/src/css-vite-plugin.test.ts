import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal/build";
import { buildRuntimeApp, createRuntimeHandler } from "@kamski-js/frontend/internal";
import { buildApp } from "./build/build.ts";
import { frameworkAlias, frameworkEntries } from "./build/framework-paths.ts";
import { collectBuildStylesheets, mergeStylesheets } from "./build/stylesheets.ts";
import { loadVitePlugins, vitePluginDeclarationKey } from "./build/vite-plugins.ts";
import { startDevServer } from "./dev/dev.ts";
import { copyFixture, until } from "./fixture.test-helpers.ts";

async function cssApp(): Promise<string> {
  const app = await copyFixture("mini-plain");
  await mkdir(join(app, "lib"), { recursive: true });
  await mkdir(join(app, "islands"), { recursive: true });
  await writeFile(
    join(app, "kamski.config.ts"),
    `
      import { defineConfig, definePlugin } from "@kamski-js/frontend";
      export default defineConfig({
        plugins: [
          definePlugin({
            name: "token",
            vite: { module: "./lib/token-plugin.ts", options: { replacement: "plugin-applied" } },
          }),
        ],
      });
    `,
  );
  await writeFile(
    join(app, "lib/token-plugin.ts"),
    `
      import { defineVitePlugin } from "@kamski-js/frontend";
      export default defineVitePlugin((options) => ({
        name: "token",
        transform(code, id) {
          return id.endsWith(".tsx") ? code.replaceAll("PLUGIN_TOKEN", options.replacement) : null;
        },
        generateBundle() {
          this.emitFile({ type: "asset", fileName: "extra.css", source: ".extra { color: rgb(9, 9, 9); }" });
        },
      }));
    `,
  );
  await writeFile(join(app, "routes/page.module.css"), ".page { color: rgb(1, 2, 3); }\n");
  await writeFile(join(app, "routes/global.css"), ".global { color: rgb(4, 5, 6); }\n");
  await writeFile(
    join(app, "routes/index.tsx"),
    `
      import styles from "./page.module.css";
      import "./global.css";
      import Counter from "../islands/Counter.tsx";
      export default function Home() {
        return <main class={styles.page}>PLUGIN_TOKEN<Counter /></main>;
      }
    `,
  );
  await writeFile(
    join(app, "routes/live.tsx"),
    `
      import { definePage } from "@kamski-js/frontend";
      import styles from "./page.module.css";
      export const page = definePage({ render: "server" });
      export default function Live() {
        return <main class={styles.page}>live</main>;
      }
    `,
  );
  await writeFile(join(app, "islands/counter.module.css"), ".counter { color: rgb(7, 8, 9); }\n");
  await writeFile(
    join(app, "islands/Counter.tsx"),
    `
      import { defineIsland } from "@kamski-js/frontend";
      import styles from "./counter.module.css";
      export function Counter() {
        return <button class={styles.counter} type="button">PLUGIN_TOKEN</button>;
      }
      export default defineIsland(Counter, { trigger: "load" });
    `,
  );
  return app;
}

describe("stylesheet collection", () => {
  it("merges unique stylesheet contents and removes collected sources", async () => {
    const app = await copyFixture("mini-plain"),
      first = join(app, "first.css"),
      duplicate = join(app, "duplicate.css"),
      empty = join(app, "empty.css"),
      target = join(app, "assets/client.css");
    await writeFile(first, ".a { color: red; }");
    await writeFile(duplicate, ".a { color: red; }");
    await writeFile(empty, "  \n");
    await expect(
      mergeStylesheets({ remove: [first, target], sources: [first, duplicate, empty], target }),
    ).resolves.toBe(true);
    await expect(readFile(target, "utf8")).resolves.toBe(".a { color: red; }\n");
    await expect(readFile(first, "utf8")).rejects.toThrow();
    await expect(mergeStylesheets({ sources: [empty], target })).resolves.toBe(false);
    const root = await mkdtemp(join(tmpdir(), "kamski-css-")),
      outDir = join(root, "dist"),
      serverCss = join(root, "server.css"),
      written: string[] = [];
    await writeFile(serverCss, ".from-server { color: red; }\n");
    await expect(
      collectBuildStylesheets({
        clientCssFiles: [],
        outDir,
        outDirName: "dist",
        publicFiles: [],
        root,
        serverCssFiles: [serverCss],
        written,
      }),
    ).resolves.toEqual(["/assets/client.css"]);
    expect(written).toEqual(["dist/assets/client.css"]);
    await expect(
      collectBuildStylesheets({
        clientCssFiles: [],
        outDir,
        outDirName: "dist",
        publicFiles: [],
        root,
        serverCssFiles: [serverCss],
        written,
      }),
    ).resolves.toEqual(["/assets/client.css"]);
    expect(written).toEqual(["dist/assets/client.css"]);
    const clientTarget = join(outDir, "assets/client.css"),
      clientExtra = join(outDir, "assets/extra.css");
    await writeFile(clientExtra, ".from-client { color: blue; }\n");
    await expect(
      collectBuildStylesheets({
        clientCssFiles: [clientTarget, clientExtra],
        outDir,
        outDirName: "dist",
        publicFiles: [],
        root,
        serverCssFiles: [],
        written,
      }),
    ).resolves.toEqual(["/assets/client.css"]);
    await expect(readFile(clientTarget, "utf8")).resolves.toContain(".from-client");
    await expect(
      collectBuildStylesheets({
        clientCssFiles: [],
        outDir,
        outDirName: "dist",
        publicFiles: [],
        root,
        serverCssFiles: [],
        written,
      }),
    ).resolves.toEqual([]);
    await expect(readFile(target, "utf8")).rejects.toThrow();
  });

  it("loads no plugins when none are declared", async () => {
    const app = await copyFixture("mini-plain"),
      config = resolveConfig(),
      framework = frameworkEntries(),
      alias = frameworkAlias(framework, null);
    await expect(
      loadVitePlugins({
        alias,
        config,
        root: app,
        workDir: join(app, ".kamski"),
      }),
    ).resolves.toEqual([]);
    expect(vitePluginDeclarationKey(config)).toBe("[]");
    await mkdir(join(app, "lib"), { recursive: true });
    await writeFile(
      join(app, "lib/named-plugin.ts"),
      'export const named = { name: "named-plugin" };\n',
    );
    const namedConfig = resolveConfig({
      plugins: [{ name: "named", vite: { export: "named", module: "./lib/named-plugin.ts" } }],
    });
    await expect(
      loadVitePlugins({ alias, config: namedConfig, root: app, workDir: join(app, ".kamski") }),
    ).resolves.toEqual([{ name: "named-plugin" }]);
  });
});

describe("css imports and vite plugins", () => {
  it("collects page, global, and island css and links it in static and server pages", async () => {
    const app = await cssApp(),
      result = await buildApp(app),
      css = await readFile(join(app, "dist/assets/client.css"), "utf8"),
      html = await readFile(join(app, "dist/index.html"), "utf8");
    expect(css).toContain("color:#010203");
    expect(css).toContain(".global{color:#040506}");
    expect(css).toContain("color:#070809");
    expect(css).toContain(".extra { color: rgb(9, 9, 9); }");
    expect(html).toContain('<link rel="stylesheet" href="/assets/client.css">');
    expect(html).toContain("plugin-applied");
    expect(result.written).toContain("dist/assets/client.css");
    expect(result.written).not.toContain("dist/assets/extra.css");
    const { runtimeApp } = await buildRuntimeApp(app),
      handler = createRuntimeHandler(runtimeApp, async () => null),
      response = await handler(new Request("https://example.test/live"));
    expect(await response.text()).toContain('<link rel="stylesheet" href="/assets/client.css">');
    const worker = await readFile(join(app, ".kamski/internal/cloudflare/worker.ts"), "utf8");
    expect(worker).toContain('stylesheets: ["/assets/client.css"]');
  }, 60_000);

  it("rejects a public file colliding with the collected stylesheet", async () => {
    const app = await cssApp();
    await mkdir(join(app, "public/assets"), { recursive: true });
    await writeFile(join(app, "public/assets/client.css"), ".public {}\n");
    await expect(buildApp(app)).rejects.toThrow(
      "public file assets/client.css collides with the stylesheet collected from CSS imports",
    );
  }, 60_000);

  it("serves the collected stylesheet in dev and asks for a restart on declaration change", async () => {
    const app = await cssApp(),
      server = await startDevServer(app, { port: 0 });
    try {
      const page = await fetch(`http://127.0.0.1:${server.port}/`),
        html = await page.text();
      expect(html).toContain('<link rel="stylesheet" href="/assets/client.css">');
      expect(html).toContain("plugin-applied");
      const css = await fetch(`http://127.0.0.1:${server.port}/assets/client.css`);
      expect(await css.text()).toContain("color:#010203");
      await writeFile(
        join(app, "kamski.config.ts"),
        `
          import { defineConfig, definePlugin } from "@kamski-js/frontend";
          export default defineConfig({
            plugins: [
              definePlugin({
                name: "token",
                vite: { module: "./lib/token-plugin.ts", options: { replacement: "changed" } },
              }),
            ],
          });
        `,
      );
      const restarted = await until(async () => {
        const response = await fetch(`http://127.0.0.1:${server.port}/`);
        return (await response.text()).includes("restart `kamski dev`");
      }, 15_000);
      expect(restarted).toBe(true);
    } finally {
      await server.close();
    }
  }, 60_000);
});
