import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { pwaReservedPaths, writePwaFiles } from "../src/build/pwa-output.ts";

const pwaBase = {
  backgroundColor: "#ffffff",
  icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
  name: "Notes",
  themeColor: "#111111",
};
const pwa = { ...pwaBase, offline: "/offline" };

describe("pwa build outputs", () => {
  it("reserves the generated PWA paths for plugin outputs", () => {
    expect(pwaReservedPaths(resolveConfig())).toEqual([]);
    expect(pwaReservedPaths(resolveConfig({ pwa }))).toEqual([
      "/manifest.webmanifest",
      "/sw.js",
      "/kamski-sw-register.js",
    ]);
  });

  it("writes manifest, worker, and register files with a shell precache", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-pwa-"));
    const config = resolveConfig({ pwa });
    const files: Record<string, string> = {
      "assets/client.js": "client",
      "assets/style.css": "style",
      "icon.svg": "<svg />",
      "images/cover.png": "png",
      "index.html": "home",
      "offline/index.html": "offline",
      "page.html": "page",
      _headers: "headers",
      _redirects: "redirects",
    };
    await Promise.all(
      Object.entries(files).map(async ([file, content]) => {
        await mkdir(join(root, "dist", file, ".."), { recursive: true });
        await writeFile(join(root, "dist", file), content);
      }),
    );
    const written = [...Object.keys(files).map((file) => `dist/${file}`), "other.txt"];
    await writePwaFiles({ config, outDir: join(root, "dist"), publicFiles: [], root, written });
    expect(written).toContain("dist/manifest.webmanifest");
    const worker = await readFile(join(root, "dist", "sw.js"), "utf8");
    expect(worker).toContain('"/offline/"');
    expect(worker).toContain('"/offline"');
    expect(worker).toContain('"/assets/client.js"');
    expect(worker).toContain('"/assets/style.css"');
    expect(worker).toContain('"/page.html"');
    expect(worker).toContain('"/manifest.webmanifest"');
    expect(worker).toContain('"/kamski-sw-register.js"');
    expect(worker).not.toContain("cover.png");
    expect(worker).not.toContain("icon.svg");
    expect(worker).not.toContain("_headers");
    expect(worker).not.toContain("_redirects");
    const cacheName = /const CACHE = "[^"]+"/u.exec(worker)?.[0];
    await writeFile(join(root, "dist", "assets", "client.js"), "client changed");
    await writePwaFiles({
      config,
      outDir: join(root, "dist"),
      publicFiles: [],
      root,
      written: [...written],
    });
    const updated = await readFile(join(root, "dist", "sw.js"), "utf8");
    expect(/const CACHE = "[^"]+"/u.exec(updated)?.[0]).not.toBe(cacheName);
    await writePwaFiles({
      config: resolveConfig(),
      outDir: join(root, "dist"),
      publicFiles: [],
      root,
      written,
    });
    await expect(
      writePwaFiles({
        config,
        outDir: join(root, "dist"),
        publicFiles: ["sw.js"],
        root,
        written,
      }),
    ).rejects.toThrow("conflicts with the generated PWA file");
  });

  it("precaches every output file with precache all and verifies declared targets", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-pwa-all-"));
    await mkdir(join(root, "dist", "images"), { recursive: true });
    await writeFile(join(root, "dist", "index.html"), "home");
    await writeFile(join(root, "dist", "icon.svg"), "<svg />");
    await writeFile(join(root, "dist", "images", "cover.png"), "png");
    await writeFile(join(root, "dist", "data.json"), "{}");
    const written = ["dist/index.html", "dist/icon.svg", "dist/images/cover.png", "dist/data.json"];
    await writePwaFiles({
      config: resolveConfig({ pwa: { ...pwaBase, precache: "all" } }),
      outDir: join(root, "dist"),
      publicFiles: [],
      root,
      written: [...written],
    });
    const worker = await readFile(join(root, "dist", "sw.js"), "utf8");
    expect(worker).toContain('"/images/cover.png"');
    expect(worker).toContain('"/icon.svg"');
    expect(worker).toContain('"/data.json"');
    await expect(
      writePwaFiles({
        config: resolveConfig({
          pwa: {
            ...pwaBase,
            icons: [{ sizes: "any", src: "/missing.svg", type: "image/svg+xml" }],
          },
        }),
        outDir: join(root, "dist"),
        publicFiles: [],
        root,
        written: [...written],
      }),
    ).rejects.toThrow("pwa precache target /missing.svg does not exist");
    await expect(
      writePwaFiles({
        config: resolveConfig({ pwa: { ...pwa, offline: "/nowhere" } }),
        outDir: join(root, "dist"),
        publicFiles: [],
        root,
        written: [...written],
      }),
    ).rejects.toThrow("pwa precache target /nowhere does not exist");
    await expect(
      writePwaFiles({
        config: resolveConfig({
          pwa: {
            ...pwaBase,
            icons: [{ sizes: "any", src: "/../secret.txt", type: "text/plain" }],
          },
        }),
        outDir: join(root, "dist"),
        publicFiles: [],
        root,
        written: [...written],
      }),
    ).rejects.toThrow("pwa precache target /../secret.txt does not exist");
  });
});
