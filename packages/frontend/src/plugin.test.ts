import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";
import {
  assertBuildPluginContribution,
  assertServerPluginContribution,
  resolveBuildPlugin,
  resolveServerPlugin,
  resolveVitePlugin,
} from "./plugin-contribution.ts";
import { documentHead } from "./render/render.ts";
import {
  defineBuildPlugin,
  definePlugin,
  defineServerPlugin,
  defineVitePlugin,
  validatePluginDeclaration,
  validatePlugins,
} from "./plugin.ts";
import { defineMiddleware } from "./routing/middleware.ts";

function withOptions(options: unknown): () => unknown {
  return () => validatePluginDeclaration({ build: { module: "x", options }, name: "x" });
}

describe("plugin declarations", () => {
  it("normalizes relative modules and keeps package specifiers and options", () => {
    expect(
      definePlugin({
        build: {
          module: "./lib/robots.ts",
          options: { disallow: ["/search"], nested: { on: true } },
        },
        name: "@acme/robots",
        server: { export: "server", module: "@acme/robots/server" },
      }),
    ).toEqual({
      build: {
        module: "./lib/robots.ts",
        options: { disallow: ["/search"], nested: { on: true } },
      },
      name: "@acme/robots",
      server: { export: "server", module: "@acme/robots/server" },
    });
    expect(definePlugin({ name: "plain", server: { module: "plain-plugin" } })).toEqual({
      name: "plain",
      server: { module: "plain-plugin" },
    });
  });

  it("rejects declarations outside the declared shape", () => {
    expect(() => validatePluginDeclaration(null)).toThrow("must be an object");
    expect(() => validatePluginDeclaration({ client: {}, name: "x" })).toThrow(
      'unknown field "client"',
    );
    expect(() => validatePluginDeclaration({ name: "Bad Name", server: { module: "x" } })).toThrow(
      "lowercase slug",
    );
    expect(() => validatePluginDeclaration({ name: 3, server: { module: "x" } })).toThrow(
      "lowercase slug",
    );
    expect(() => validatePluginDeclaration({ name: "empty" })).toThrow("neither a build module");
    expect(() => validatePluginDeclaration({ build: "x", name: "x" })).toThrow(
      "must be an object naming a module",
    );
    expect(() =>
      validatePluginDeclaration({ build: { extra: 1, module: "x" }, name: "x" }),
    ).toThrow('unknown field "extra"');
    expect(() => validatePluginDeclaration({ build: { module: "" }, name: "x" })).toThrow(
      "non-empty string",
    );
    expect(() => validatePluginDeclaration({ build: { module: 3 }, name: "x" })).toThrow(
      "non-empty string",
    );
    for (const module of [
      "./",
      "./a//b.ts",
      "./a/./b.ts",
      "./a/../b.ts",
      String.raw`./a\b.ts`,
      "./a.ts?x",
      "./a.ts#x",
    ]) {
      expect(() => validatePluginDeclaration({ build: { module }, name: "x" })).toThrow(
        "relative path inside the app root",
      );
    }
    for (const module of [
      "/abs/plugin.ts",
      "../plugin.ts",
      "node:fs",
      "#kamski/client",
      "has space",
      "@acme/",
      "UPPER",
    ]) {
      expect(() => validatePluginDeclaration({ build: { module }, name: "x" })).toThrow(
        "package specifier",
      );
    }
    expect(() =>
      validatePluginDeclaration({ build: { export: "not a name", module: "x" }, name: "x" }),
    ).toThrow("must be an export name");
    expect(() =>
      validatePluginDeclaration({ build: { export: 3, module: "x" }, name: "x" }),
    ).toThrow("must be an export name");
  });

  it("rejects plugin modules inside convention directories", () => {
    expect(() =>
      validatePluginDeclaration({ name: "x", server: { module: "./routes/plugin.ts" } }, [
        "routes",
      ]),
    ).toThrow('inside the "routes/" directory');
    expect(
      validatePluginDeclaration({ name: "x", server: { module: "./routes-extra/plugin.ts" } }, [
        "routes",
      ]).server?.module,
    ).toBe("./routes-extra/plugin.ts");
  });

  it("requires JSON options", () => {
    expect(withOptions(null)).not.toThrow();
    expect(withOptions([1, "a", true, null])).not.toThrow();
    expect(withOptions(Object.create(null))).not.toThrow();
    expect(withOptions(Number.NaN)).toThrow("numbers must be finite");
    expect(withOptions(Number.POSITIVE_INFINITY)).toThrow("numbers must be finite");
    expect(withOptions(() => 1)).toThrow("must be a JSON value");
    expect(withOptions(undefined)).not.toThrow();
    expect(withOptions({ nested: undefined })).toThrow("must be a JSON value");
    expect(withOptions(new Date())).toThrow("plain objects only");
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(withOptions(cyclic)).toThrow("cycles are not JSON");
    const cyclicList: unknown[] = [];
    cyclicList.push(cyclicList);
    expect(withOptions(cyclicList)).toThrow("cycles are not JSON");
    const shared = { on: true };
    expect(withOptions({ a: shared, b: shared })).not.toThrow();
  });

  it("validates the config plugin list", () => {
    expect(validatePlugins([], [])).toEqual([]);
    expect(() => validatePlugins({}, [])).toThrow("plugins must be an array");
    expect(() =>
      validatePlugins(
        Array.from({ length: 65 }, (_, index) => ({ name: `p${index}`, server: { module: "x" } })),
        [],
      ),
    ).toThrow("at most 64");
    expect(() =>
      validatePlugins(
        [
          { name: "same", server: { module: "x" } },
          { name: "same", build: { module: "y" } },
        ],
        [],
      ),
    ).toThrow('declares "same" twice');
    expect(
      resolveConfig({ plugins: [{ name: "robots", build: { module: "./lib/robots.ts" } }] })
        .plugins,
    ).toEqual([{ build: { module: "./lib/robots.ts" }, name: "robots" }]);
    expect(resolveConfig().plugins).toBeUndefined();
    expect(() =>
      resolveConfig({ plugins: [{ name: "x", server: { module: "./routes/x.ts" } }] }),
    ).toThrow('inside the "routes/" directory');
    expect(() =>
      resolveConfig({ plugins: [{ name: "x", server: { module: "./public/x.ts" } }] }),
    ).toThrow('inside the "public/" directory');
  });
});

describe("build plugin contributions", () => {
  it("accepts outputs and factories, including async factories", async () => {
    const contribution = { outputs: [{ content: "User-agent: *\n", path: "/robots.txt" }] };
    expect(defineBuildPlugin(contribution)).toBe(contribution);
    expect(assertBuildPluginContribution("robots", contribution)).toEqual(contribution);
    await expect(resolveBuildPlugin("robots", contribution, undefined)).resolves.toEqual(
      contribution,
    );
    await expect(
      resolveBuildPlugin(
        "robots",
        async (options: unknown) => ({
          outputs: [{ content: () => JSON.stringify(options), path: "/options.json" }],
        }),
        { on: true },
      ),
    ).resolves.toMatchObject({ outputs: [{ path: "/options.json" }] });
  });

  it("rejects contributions outside the declared shape", async () => {
    expect(() => assertBuildPluginContribution("x", null)).toThrow("build contribution object");
    expect(() => assertBuildPluginContribution("x", { extra: 1, outputs: [] })).toThrow(
      'unknown field "extra"',
    );
    expect(() => assertBuildPluginContribution("x", {})).toThrow("at least one output");
    expect(() => assertBuildPluginContribution("x", { outputs: "no" })).toThrow(
      "at least one output",
    );
    expect(() => assertBuildPluginContribution("x", { outputs: [null] })).toThrow(
      "objects with path and content",
    );
    expect(() =>
      assertBuildPluginContribution("x", { outputs: [{ content: "a", extra: 1, path: "/a.txt" }] }),
    ).toThrow('unknown field "extra"');
    expect(() =>
      assertBuildPluginContribution("x", {
        outputs: [
          { content: "a", path: "/a.txt" },
          { content: "b", path: "/a.txt" },
        ],
      }),
    ).toThrow("declares build output /a.txt twice");
    expect(() =>
      assertBuildPluginContribution("x", { outputs: [{ content: 3, path: "/a.txt" }] }),
    ).toThrow("content must be a string or a function");
    await expect(
      resolveBuildPlugin(
        "x",
        () => {
          throw new Error("boom");
        },
        undefined,
      ),
    ).rejects.toThrow('plugin "x" build module failed: boom');
  });

  it("rejects output paths the framework owns or cannot serve as files", () => {
    for (const path of ["robots.txt", "/", 3]) {
      expect(() =>
        assertBuildPluginContribution("x", { outputs: [{ content: "a", path }] }),
      ).toThrow("absolute path");
    }
    for (const path of [
      "/a//b.txt",
      "/a/./b.txt",
      "/a/../b.txt",
      "/a.txt?x",
      "/a.txt#x",
      "/dir/",
      String.raw`/a\b.txt`,
    ]) {
      expect(() =>
        assertBuildPluginContribution("x", { outputs: [{ content: "a", path }] }),
      ).toThrow("plain file path");
    }
    for (const path of ["/_headers", "/_redirects"]) {
      expect(() =>
        assertBuildPluginContribution("x", { outputs: [{ content: "a", path }] }),
      ).toThrow("reserved for the framework");
    }
    for (const path of ["/assets/plugin.txt", "/images/plugin.txt"]) {
      expect(() =>
        assertBuildPluginContribution("x", { outputs: [{ content: "a", path }] }),
      ).toThrow("framework-owned directory");
    }
    for (const path of ["/page.html", "/page.htm", "/PAGE.HTML"]) {
      expect(() =>
        assertBuildPluginContribution("x", { outputs: [{ content: "a", path }] }),
      ).toThrow("pages are declared routes");
    }
    expect(
      assertBuildPluginContribution("x", {
        outputs: [{ content: "a", path: "/.well-known/security.txt" }],
      }).outputs[0]?.path,
    ).toBe("/.well-known/security.txt");
  });
});

describe("server plugin contributions", () => {
  const middleware = defineMiddleware(async (_request, next) => next());

  it("accepts middleware, hooks, and factories", () => {
    const hooks = { onRequest: () => undefined };
    expect(defineServerPlugin({ middleware })).toEqual({ middleware });
    expect(assertServerPluginContribution("x", { hooks, middleware })).toEqual({
      hooks,
      middleware,
    });
    expect(
      assertServerPluginContribution("x", { hooks: { onError: undefined }, middleware }),
    ).toEqual({
      hooks: { onError: undefined },
      middleware,
    });
    expect(resolveServerPlugin("x", { middleware }, undefined)).toEqual({ middleware });
    expect(
      resolveServerPlugin(
        "x",
        (options: unknown) => ({ hooks: { onResponse: () => options } }),
        null,
      ),
    ).toMatchObject({ hooks: expect.anything() });
  });

  it("rejects contributions outside the declared shape", () => {
    expect(() => assertServerPluginContribution("x", null)).toThrow("server contribution object");
    expect(() => assertServerPluginContribution("x", { extra: 1, middleware })).toThrow(
      'unknown field "extra"',
    );
    expect(() => assertServerPluginContribution("x", { middleware: "no" })).toThrow(
      "middleware must be a function",
    );
    expect(() => assertServerPluginContribution("x", { hooks: "no" })).toThrow(
      "hooks must be an object",
    );
    expect(() =>
      assertServerPluginContribution("x", { hooks: { onStart: () => undefined } }),
    ).toThrow('unknown field "onStart"');
    expect(() => assertServerPluginContribution("x", { hooks: { onRequest: "no" } })).toThrow(
      "hooks.onRequest must be a function",
    );
    expect(() => assertServerPluginContribution("x", {})).toThrow("must declare middleware, hooks");
    expect(() => assertServerPluginContribution("x", { hooks: {} })).toThrow(
      "must declare middleware, hooks",
    );
    expect(() =>
      resolveServerPlugin(
        "x",
        () => {
          throw new Error("boom");
        },
        undefined,
      ),
    ).toThrow('plugin "x" server module failed: boom');
  });
});

describe("vite plugin realm", () => {
  it("accepts a vite-only declaration and resolves plugin objects and factories", async () => {
    expect(
      definePlugin({ name: "css", vite: { export: "cssPlugin", module: "./lib/css.ts" } }),
    ).toEqual({ name: "css", vite: { export: "cssPlugin", module: "./lib/css.ts" } });
    const plugin = { name: "css" };
    expect(defineVitePlugin(plugin)).toBe(plugin);
    const factory = defineVitePlugin(async (options: unknown) => [
      { name: "css", options },
      { name: "css-extra" },
    ]);
    await expect(resolveVitePlugin("css", plugin, undefined)).resolves.toEqual([plugin]);
    await expect(resolveVitePlugin("css", factory, { on: true })).resolves.toEqual([
      { name: "css", options: { on: true } },
      { name: "css-extra" },
    ]);
  });

  it("rejects vite contributions outside the declared shape", async () => {
    await expect(resolveVitePlugin("css", [], undefined)).rejects.toThrow(
      "at least one Vite plugin",
    );
    await expect(resolveVitePlugin("css", null, undefined)).rejects.toThrow(
      "must export a Vite plugin object with a name",
    );
    await expect(resolveVitePlugin("css", { name: "" }, undefined)).rejects.toThrow(
      "must export a Vite plugin object with a name",
    );
    await expect(
      resolveVitePlugin(
        "css",
        () => {
          throw new Error("boom");
        },
        undefined,
      ),
    ).rejects.toThrow('plugin "css" vite module failed: boom');
  });

  it("links collected stylesheets in the document head", () => {
    const head = documentHead({
      stylesheets: ["/assets/client.css", "/assets/extra.css?a=1&b=2"],
      title: "styled",
    });
    expect(head).toContain('<link rel="stylesheet" href="/assets/client.css">');
    expect(head).toContain('<link rel="stylesheet" href="/assets/extra.css?a=1&amp;b=2">');
    expect(documentHead({ title: "plain" })).not.toContain('rel="stylesheet"');
  });
});
