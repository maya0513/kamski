import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createRouter, resolveConfig } from "@kamski-js/frontend/internal";
import { writeOutDirExtras } from "./build/build-outputs.ts";
import { canonicalDevRedirect, produceResponse } from "./dev/dev-http-state.ts";
import { fakeDevContext, fakeModule } from "./dev.test-helpers.ts";

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kamski-canonical-dev-"));
}

function stateWith(overrides: Record<string, unknown> = {}) {
  const module = fakeModule();
  return {
    buildModule: module,
    config: resolveConfig(overrides.config as never),
    feeds: new Map(),
    hasError: false,
    hasNotfound: false,
    module,
    pages:
      overrides.pages === undefined
        ? createRouter([
            { pattern: "/", value: "/" },
            { pattern: "/about", value: "/about" },
          ])
        : overrides.pages,
    stylesheets: [],
  } as never;
}

describe("canonicalDevRedirect", () => {
  it("redirects page, locale, asset, and public variants only", async () => {
    const root = await tempRoot();
    await mkdir(join(root, "assets"), { recursive: true });
    await writeFile(join(root, "assets", "client.js"), "export {};\n");
    await mkdir(join(root, "public"), { recursive: true });
    await writeFile(join(root, "public", "robots.txt"), "robots\n");
    const state = stateWith({
      config: { i18n: { locales: ["en", "ja"], prefixDefaultLocale: true }, lang: "en" },
    });
    const ctx = fakeDevContext(root, { status: { state } });
    const redirect = async (path: string, method = "GET") =>
      canonicalDevRedirect(
        ctx,
        state,
        new Request(`http://localhost${path}`, { method }),
        new URL(`http://localhost${path}`).pathname,
      );
    expect(await redirect("/about")).toBeNull();
    expect((await redirect("/ja/about/?x=1"))?.headers.get("location")).toBe("/ja/about?x=1");
    expect((await redirect("/ja/"))?.headers.get("location")).toBe("/ja");
    expect((await redirect("/about/", "POST"))?.status).toBe(308);
    expect((await redirect("/assets/client.js/"))?.headers.get("location")).toBe(
      "/assets/client.js",
    );
    expect((await redirect("/robots.txt/"))?.headers.get("location")).toBe("/robots.txt");
    expect(await redirect("/assets/nope.js/")).toBeNull();
    expect(await redirect("/nope/")).toBeNull();
    expect(await redirect("/nope/", "POST")).toBeNull();
    const noPages = stateWith({ pages: null });
    expect(
      await canonicalDevRedirect(ctx, noPages, new Request("http://localhost/about/"), "/about/"),
    ).toBeNull();
    const produced = await produceResponse(
      ctx,
      state,
      new Request("http://localhost/about/"),
      "/about/",
      { cookies: [], error: undefined, hasError: false },
    );
    expect(produced.status).toBe(308);
    expect(produced.headers.get("location")).toBe("/about");
  });

  it("merges a public _redirects file after the canonical rules", async () => {
    const root = await tempRoot();
    await mkdir(join(root, "public"), { recursive: true });
    await writeFile(join(root, "public", "_redirects"), "/old /new 301\n");
    const written: string[] = [];
    await writeOutDirExtras({
      feedOutputs: [],
      imageFiles: [],
      outDir: join(root, "dist"),
      pagePaths: ["/about"],
      publicFiles: ["_redirects"],
      root,
      site: undefined,
      workDir: root,
      written,
    });
    const source = await readFile(join(root, "dist", "_redirects"), "utf8");
    expect(source).toContain("/about/ /about 308\n\n/old /new 301\n");
    const missingRoot = await tempRoot();
    await writeOutDirExtras({
      feedOutputs: [],
      imageFiles: [],
      outDir: join(missingRoot, "dist"),
      pagePaths: ["/about"],
      publicFiles: ["_redirects"],
      root: missingRoot,
      site: undefined,
      workDir: missingRoot,
      written: [],
    });
    const missing = await readFile(join(missingRoot, "dist", "_redirects"), "utf8");
    expect(missing).toContain("/about/ /about 308");
    expect(missing).not.toContain("/old");
  });
});
