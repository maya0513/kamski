import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { buildApp } from "./build/build.ts";
import { frameworkAlias, frameworkEntries } from "./build/framework-paths.ts";
import { declaredPluginModules } from "./build/plugin-outputs.ts";
import { runPreparePlugins } from "./build/prepare-plugins.ts";
import { startDevServer } from "./dev/dev.ts";
import { snapshotSources, watchChangeKind } from "./dev/dev-watch.ts";
import { fakeDevContext } from "./dev.test-helpers.ts";
import { appWith, copyFixture, until } from "./fixture.test-helpers.ts";

const alias = frameworkAlias(frameworkEntries(), null);

async function run(
  root: string,
  config: ReturnType<typeof resolveConfig>,
  changedFiles: readonly string[] | null,
) {
  return runPreparePlugins({ alias, changedFiles, config, root, workDir: join(root, ".kamski") });
}

function cssPluginSource(name: string, output: string, input: string): string {
  return `
    import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
    import { dirname, join } from "node:path";
    import { definePreparePlugin } from "@kamski-js/frontend";
    export default definePreparePlugin({
      inputs: [${JSON.stringify(input)}],
      outputs: [${JSON.stringify(output)}],
      generate: async ({ root }) => {
        await appendFile(join(root, "prepare.log"), ${JSON.stringify(`${name}\n`)});
        const source = await readFile(join(root, ${JSON.stringify(input)}), "utf8").catch(() => "");
        await mkdir(dirname(join(root, ${JSON.stringify(output)})), { recursive: true });
        await writeFile(join(root, ${JSON.stringify(output)}), source.toUpperCase());
      },
    });
  `;
}

describe("prepare plugin runner", () => {
  it("does nothing without prepare plugins", async () => {
    const root = await appWith({ "package.json": '{"name":"app","type":"module"}' });
    await expect(run(root, resolveConfig(), null)).resolves.toEqual([]);
  });

  it("generates declared outputs serially in declaration order with options", async () => {
    const root = await appWith({
      "lib/first.ts": cssPluginSource("first", "public/first.css", "styles/first.css"),
      "lib/second.ts": `
        import { appendFile, readFile, writeFile } from "node:fs/promises";
        import { join } from "node:path";
        import { definePreparePlugin } from "@kamski-js/frontend";
        export const secondPrepare = definePreparePlugin((options) => ({
          inputs: ["public/first.css"],
          outputs: ["public/second.css"],
          generate: async ({ root }) => {
            await appendFile(join(root, "prepare.log"), "second\\n");
            const first = await readFile(join(root, "public/first.css"), "utf8");
            await writeFile(join(root, "public/second.css"), first + options.suffix);
          },
        }));
      `,
      "package.json": '{"name":"app","type":"module"}',
      "styles/first.css": "body { color: red; }",
    });
    const config = resolveConfig({
      plugins: [
        { name: "first", prepare: { module: "./lib/first.ts" } },
        {
          name: "second",
          prepare: { export: "secondPrepare", module: "./lib/second.ts", options: { suffix: "!" } },
        },
      ],
    });
    await expect(run(root, config, null)).resolves.toEqual([
      { inputs: ["styles/first.css"], name: "first", outputs: ["public/first.css"] },
      { inputs: ["public/first.css"], name: "second", outputs: ["public/second.css"] },
    ]);
    expect(await readFile(join(root, "prepare.log"), "utf8")).toBe("first\nsecond\n");
    expect(await readFile(join(root, "public/second.css"), "utf8")).toBe("BODY { COLOR: RED; }!");
  });

  it("reruns only when inputs, the declaration, or a chained output changed", async () => {
    const root = await appWith({
      "lib/css.ts": cssPluginSource("css", "public/style.css", "styles/input.css"),
      "lib/chain.ts": cssPluginSource("chain", "public/chain.css", "public/style.css"),
      "package.json": '{"name":"app","type":"module"}',
      "styles/input.css": "a {}",
    });
    const config = resolveConfig({
      plugins: [
        { name: "css", prepare: { module: "./lib/css.ts" } },
        { name: "chain", prepare: { module: "./lib/chain.ts" } },
      ],
    });
    await run(root, config, null);
    await writeFile(join(root, "prepare.log"), "");
    await run(root, config, ["routes/index.tsx"]);
    expect(await readFile(join(root, "prepare.log"), "utf8")).toBe("");
    await run(root, config, ["styles/input.css"]);
    expect(await readFile(join(root, "prepare.log"), "utf8")).toBe("css\nchain\n");
    await writeFile(join(root, "prepare.log"), "");
    await run(root, config, ["lib/chain.ts"]);
    expect(await readFile(join(root, "prepare.log"), "utf8")).toBe("chain\n");
    await writeFile(join(root, "prepare.log"), "");
    await run(root, config, ["kamski.config.ts"]);
    expect(await readFile(join(root, "prepare.log"), "utf8")).toBe("css\nchain\n");
    await writeFile(join(root, "prepare.log"), "");
    await rm(join(root, "public/style.css"));
    await run(root, config, []);
    expect(await readFile(join(root, "prepare.log"), "utf8")).toBe("css\nchain\n");
  });

  it("loads prepare plugins from package specifiers", async () => {
    const root = await appWith({
      "node_modules/@acme/css-prepare/index.js": `
        import { mkdir, writeFile } from "node:fs/promises";
        import { join } from "node:path";
        export default {
          inputs: [],
          outputs: ["public/pkg.css"],
          generate: async ({ root }) => {
            await mkdir(join(root, "public"), { recursive: true });
            await writeFile(join(root, "public/pkg.css"), "pkg {}");
          },
        };
      `,
      "node_modules/@acme/css-prepare/package.json":
        '{"name":"@acme/css-prepare","type":"module","exports":"./index.js"}',
      "package.json": '{"name":"app","type":"module"}',
    });
    const config = resolveConfig({
      plugins: [{ name: "pkg", prepare: { module: "@acme/css-prepare" } }],
    });
    await run(root, config, []);
    expect(await readFile(join(root, "public/pkg.css"), "utf8")).toBe("pkg {}");
  });
});

describe("prepare plugin declaration reach", () => {
  it("keeps prepare modules out of the browser bundle like the other realms", () => {
    const config = resolveConfig({
      plugins: [
        { name: "css", prepare: { module: "./lib/css.ts" } },
        { name: "pkg", prepare: { module: "@acme/css/prepare" } },
      ],
    });
    expect(declaredPluginModules("/app", config)).toEqual({
      paths: [join("/app", "lib/css.ts")],
      specifiers: ["@acme/css/prepare"],
    });
  });
});

describe("prepare plugin failures", () => {
  it("names the plugin when generation fails or an output is missing", async () => {
    const root = await appWith({
      "lib/broken.ts": `
        import { definePreparePlugin } from "@kamski-js/frontend";
        export default definePreparePlugin({
          inputs: [],
          outputs: ["public/broken.css"],
          generate: () => { throw new Error("tool exited"); },
        });
      `,
      "lib/lazy.ts": `
        import { definePreparePlugin } from "@kamski-js/frontend";
        export default definePreparePlugin({
          inputs: [],
          outputs: ["public/lazy.css", "public/lazier.css"],
          generate: () => undefined,
        });
      `,
      "package.json": '{"name":"app","type":"module"}',
    });
    await expect(
      run(
        root,
        resolveConfig({ plugins: [{ name: "broken", prepare: { module: "./lib/broken.ts" } }] }),
        null,
      ),
    ).rejects.toThrow('plugin "broken" prepare failed: tool exited');
    await expect(
      run(
        root,
        resolveConfig({ plugins: [{ name: "lazy", prepare: { module: "./lib/lazy.ts" } }] }),
        null,
      ),
    ).rejects.toThrow(
      'plugin "lazy" prepare did not generate declared output public/lazy.css, public/lazier.css',
    );
  });

  it("rejects two plugins declaring the same output before generating", async () => {
    const root = await appWith({
      "lib/a.ts": cssPluginSource("a", "public/style.css", "styles/a.css"),
      "lib/b.ts": cssPluginSource("b", "public/style.css", "styles/b.css"),
      "package.json": '{"name":"app","type":"module"}',
      "styles/a.css": "a {}",
      "styles/b.css": "b {}",
    });
    const config = resolveConfig({
      plugins: [
        { name: "a", prepare: { module: "./lib/a.ts" } },
        { name: "b", prepare: { module: "./lib/b.ts" } },
      ],
    });
    await expect(run(root, config, null)).rejects.toThrow(
      'plugin "b" prepare output public/style.css conflicts with plugin "a"',
    );
    await expect(readFile(join(root, "prepare.log"), "utf8")).rejects.toThrow();
  });
});

async function cssApp(withPrepare: boolean): Promise<string> {
  const app = await copyFixture("mini-plain");
  await mkdir(join(app, "lib"), { recursive: true });
  await mkdir(join(app, "styles"), { recursive: true });
  await mkdir(join(app, "public"), { recursive: true });
  await writeFile(join(app, "styles/input.css"), "body { color: blue; }");
  await writeFile(join(app, "public/style.css"), "body { color: stale; }");
  await writeFile(
    join(app, "lib/css.ts"),
    cssPluginSource("css", "public/style.css", "styles/input.css"),
  );
  await writeFile(
    join(app, "kamski.config.ts"),
    `
      import { defineConfig, definePlugin } from "@kamski-js/frontend";
      export default defineConfig({
        requiredAssets: ["style.css"],
        plugins: ${withPrepare ? '[definePlugin({ name: "css", prepare: { module: "./lib/css.ts" } })]' : "[]"},
      });
    `,
  );
  return app;
}

describe("prepare plugins in the app build", () => {
  it("regenerates a stale required asset before scanning and bundling", async () => {
    const app = await cssApp(true);
    const result = await buildApp(app);
    expect(result.pages).toBe(1);
    expect(await readFile(join(app, "dist/style.css"), "utf8")).toBe("BODY { COLOR: BLUE; }");
  });

  it("keeps a stale required asset when no prepare plugin regenerates it", async () => {
    const app = await cssApp(false);
    await buildApp(app);
    expect(await readFile(join(app, "dist/style.css"), "utf8")).toBe("body { color: stale; }");
  });

  it("checks required assets before building the server bundle", async () => {
    const app = await cssApp(false);
    await rm(join(app, "public/style.css"));
    await writeFile(
      join(app, "routes/index.tsx"),
      'import "./missing-module.ts";\nexport default function Plain() { return <p>x</p>; }\n',
    );
    await expect(buildApp(app)).rejects.toThrow("required asset style.css is missing");
  });
});

describe("prepare plugins in dev", () => {
  it("classifies input, output, and module changes for the watcher", async () => {
    const root = await appWith({ "styles/input.txt": "a" });
    const ctx = fakeDevContext(root, {
      config: resolveConfig({
        plugins: [{ name: "css", prepare: { module: "./lib/css.ts" } }],
      }),
      preparePlugins: [
        {
          inputs: ["islands/**/*.tsx", "styles/*.txt"],
          name: "css",
          outputs: ["public/style.css"],
        },
      ],
    });
    expect(watchChangeKind(ctx, "change", join(root, "islands/Counter.tsx"))).toBe("structural");
    expect(watchChangeKind(ctx, "change", join(root, "styles/input.txt"))).toBe("structural");
    expect(watchChangeKind(ctx, "change", join(root, "public/style.css"))).toBeNull();
    expect(watchChangeKind(ctx, "add", join(root, "public/style.css"))).toBeNull();
    expect(watchChangeKind(ctx, "unlink", join(root, "public/style.css"))).toBe("structural");
    expect(watchChangeKind(ctx, "change", join(root, "lib/css.ts"))).toBe("structural");
    const snapshot = await snapshotSources(ctx);
    expect(snapshot.has(join(root, "styles/input.txt"))).toBe(true);
  });

  it("generates on startup and regenerates when an input changes", async () => {
    const app = await cssApp(true);
    const server = await startDevServer(app, { port: 0 });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const first = await fetch(`${base}/style.css`);
      expect(await first.text()).toBe("BODY { COLOR: BLUE; }");
      await writeFile(join(app, "styles/input.css"), "body { color: green; }");
      const updated = await until(async () => {
        const res = await fetch(`${base}/style.css`);
        return (await res.text()) === "BODY { COLOR: GREEN; }";
      }, 30_000);
      expect(updated).toBe(true);
    } finally {
      await server.close();
    }
  }, 60_000);
});
