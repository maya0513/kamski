import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";
import { definePlugin, definePreparePlugin } from "./plugin.ts";
import {
  assertPreparePluginContribution,
  matchPrepareInput,
  resolvePreparePlugin,
} from "./plugin-prepare.ts";

const generate = (): void => undefined;

describe("prepare plugin declarations", () => {
  it("accepts a prepare-only declaration", () => {
    expect(
      definePlugin({
        name: "tailwind",
        prepare: { export: "tailwindPrepare", module: "./lib/prepare.ts" },
      }),
    ).toEqual({
      name: "tailwind",
      prepare: { export: "tailwindPrepare", module: "./lib/prepare.ts" },
    });
    expect(
      resolveConfig({ plugins: [{ name: "css", prepare: { module: "./lib/css.ts" } }] }).plugins,
    ).toEqual([{ name: "css", prepare: { module: "./lib/css.ts" } }]);
    expect(() =>
      resolveConfig({ plugins: [{ name: "x", prepare: { module: "./routes/x.ts" } }] }),
    ).toThrow('inside the "routes/" directory');
  });
});

describe("prepare plugin contributions", () => {
  it("accepts inputs, outputs, and factories, including async factories", async () => {
    const contribution = {
      generate,
      inputs: ["styles/**/*.css", "./routes/**/*.tsx"],
      outputs: ["./public/style.css", "styled-system"],
    };
    expect(definePreparePlugin(contribution)).toBe(contribution);
    const factory = definePreparePlugin(async (options: unknown) => ({
      generate,
      inputs: [],
      outputs: [options === null ? "public/a.css" : "public/b.css"],
    }));
    expect(assertPreparePluginContribution("css", contribution)).toEqual({
      generate,
      inputs: ["styles/**/*.css", "routes/**/*.tsx"],
      outputs: ["public/style.css", "styled-system"],
    });
    await expect(resolvePreparePlugin("css", contribution, undefined)).resolves.toMatchObject({
      outputs: ["public/style.css", "styled-system"],
    });
    await expect(resolvePreparePlugin("css", factory, null)).resolves.toEqual({
      generate,
      inputs: [],
      outputs: ["public/a.css"],
    });
    await expect(
      resolvePreparePlugin(
        "css",
        () => {
          throw new Error("boom");
        },
        undefined,
      ),
    ).rejects.toThrow('plugin "css" prepare module failed: boom');
  });

  it("rejects contributions outside the declared shape", () => {
    expect(() => assertPreparePluginContribution("x", null)).toThrow("prepare contribution object");
    expect(() =>
      assertPreparePluginContribution("x", { extra: 1, generate, inputs: [], outputs: ["a.css"] }),
    ).toThrow('unknown field "extra"');
    expect(() => assertPreparePluginContribution("x", { generate, outputs: ["a.css"] })).toThrow(
      "declare its inputs as an array of globs",
    );
    expect(() =>
      assertPreparePluginContribution("x", { generate, inputs: "styles/**", outputs: ["a.css"] }),
    ).toThrow("declare its inputs as an array of globs");
    expect(() => assertPreparePluginContribution("x", { generate, inputs: [] })).toThrow(
      "at least one output",
    );
    expect(() =>
      assertPreparePluginContribution("x", { generate, inputs: [], outputs: "a.css" }),
    ).toThrow("at least one output");
    expect(() =>
      assertPreparePluginContribution("x", { generate, inputs: [], outputs: [] }),
    ).toThrow("at least one output");
    expect(() =>
      assertPreparePluginContribution("x", { generate: "no", inputs: [], outputs: ["a.css"] }),
    ).toThrow("generate must be a function");
    expect(() =>
      assertPreparePluginContribution("x", {
        generate,
        inputs: ["styles/*.css", "./styles/*.css"],
        outputs: ["a.css"],
      }),
    ).toThrow("declares prepare input styles/*.css twice");
    expect(() =>
      assertPreparePluginContribution("x", {
        generate,
        inputs: [],
        outputs: ["public/a.css", "./public/a.css"],
      }),
    ).toThrow("declares prepare output public/a.css twice");
  });

  it("rejects output paths outside the app root", () => {
    for (const output of [3, "", "./", "/public/a.css", String.raw`public\a.css`]) {
      expect(() =>
        assertPreparePluginContribution("x", { generate, inputs: [], outputs: [output] }),
      ).toThrow("prepare output path must be a relative path inside the app root");
    }
    for (const output of [
      "public//a.css",
      "public/./a.css",
      "../a.css",
      "public/a.css?x",
      "public/a.css#x",
      "public/*.css",
      "public/",
    ]) {
      expect(() =>
        assertPreparePluginContribution("x", { generate, inputs: [], outputs: [output] }),
      ).toThrow("prepare output path must be a relative path inside the app root");
    }
    for (const output of [".kamski", ".kamski/client.ts"]) {
      expect(() =>
        assertPreparePluginContribution("x", { generate, inputs: [], outputs: [output] }),
      ).toThrow('inside the ".kamski/" directory');
    }
  });

  it("rejects input globs outside the declared glob shape", () => {
    for (const input of [
      3,
      "",
      "./",
      "/styles/*.css",
      String.raw`styles\*.css`,
      "styles//*.css",
      "styles/./*.css",
      "../*.css",
      "styles/*.css#x",
      "styles/[id].tsx",
      "styles/{a,b}.css",
      "styles/a**.css",
      "styles/**.css",
    ]) {
      expect(() =>
        assertPreparePluginContribution("x", { generate, inputs: [input], outputs: ["a.css"] }),
      ).toThrow("prepare input must be a relative glob inside the app root");
    }
  });
});

describe("prepare input matching", () => {
  it("matches literals, stars, question marks, and whole-segment globstars", () => {
    expect(matchPrepareInput("styles/input.css", "styles/input.css")).toBe(true);
    expect(matchPrepareInput("styles/input.css", "styles/other.css")).toBe(false);
    expect(matchPrepareInput("styles/*.css", "styles/input.css")).toBe(true);
    expect(matchPrepareInput("styles/*.css", "styles/nested/input.css")).toBe(false);
    expect(matchPrepareInput("styles/?.css", "styles/a.css")).toBe(true);
    expect(matchPrepareInput("styles/?.css", "styles/ab.css")).toBe(false);
    expect(matchPrepareInput("routes/**/*.tsx", "routes/index.tsx")).toBe(true);
    expect(matchPrepareInput("routes/**/*.tsx", "routes/blog/post.tsx")).toBe(true);
    expect(matchPrepareInput("routes/**/*.tsx", "routes/blog/post.ts")).toBe(false);
    expect(matchPrepareInput("**/*.css", "input.css")).toBe(true);
    expect(matchPrepareInput("**", "a/b/c.txt")).toBe(true);
    expect(matchPrepareInput("a/**/b.txt", "a/b.txt")).toBe(true);
    expect(matchPrepareInput("a/**/b.txt", "a/x/y/b.txt")).toBe(true);
    expect(matchPrepareInput("a/**/b.txt", "a/x/y/c.txt")).toBe(false);
    expect(matchPrepareInput("styles/input.css", "styles/inputXcss")).toBe(false);
    expect(matchPrepareInput("a/b", "a/b/c")).toBe(false);
    expect(matchPrepareInput("a/b/c", "a/b")).toBe(false);
    expect(matchPrepareInput("**/**", "a")).toBe(true);
    expect(matchPrepareInput("**/**/b.txt", "a/c")).toBe(false);
  });
});
