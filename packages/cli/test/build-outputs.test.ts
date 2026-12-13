import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { writeFeedFiles, writeOutDirExtras, writeSitemap } from "../src/build/build-outputs.ts";
import { clientIslandFiles } from "../src/build/client-assets.ts";

describe("writeSitemap", () => {
  it("records the written sitemap path and writes the document", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-outputs-")),
      outDir = join(root, "dist"),
      written: string[] = [];
    await mkdir(outDir, { recursive: true });
    await writeSitemap({ outDir, paths: ["/"], root, site: "https://example.com", written });
    expect(written).toEqual(["dist/sitemap.xml"]);
    const xml = await readFile(join(outDir, "sitemap.xml"), "utf8");
    expect(xml).toContain("<loc>https://example.com/</loc>");
  });
});

describe("writeFeedFiles", () => {
  it("records each written feed path and writes the xml", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-outputs-")),
      outDir = join(root, "dist"),
      written: string[] = [];
    await writeFeedFiles({
      feeds: [{ path: "/blog.xml", xml: "<rss>blog</rss>" }],
      outDir,
      root,
      written,
    });
    expect(written).toEqual(["dist/blog.xml"]);
    expect(await readFile(join(outDir, "blog.xml"), "utf8")).toBe("<rss>blog</rss>");
  });
});

describe("writeOutDirExtras", () => {
  it("excludes the 404 and 500 pages from the sitemap", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-outputs-")),
      outDir = join(root, "dist"),
      workDir = join(root, ".kamski"),
      written: string[] = [];
    await mkdir(outDir, { recursive: true });
    await mkdir(join(workDir, "server"), { recursive: true });
    await writeOutDirExtras({
      feedOutputs: [],
      imageFiles: [],
      outDir,
      pagePaths: ["/", "/about", "/404", "/500"],
      root,
      site: "https://example.com",
      workDir,
      written,
    });
    const xml = await readFile(join(outDir, "sitemap.xml"), "utf8");
    expect(xml).toContain("<loc>https://example.com/</loc>");
    expect(xml).toContain("<loc>https://example.com/about</loc>");
    expect(xml).not.toContain("/404");
    expect(xml).not.toContain("/500");
  });
});

describe("clientIslandFiles", () => {
  it("keeps islands with a client trigger and drops trigger none islands", () => {
    expect(
      clientIslandFiles(["Counter.tsx", "StaticNote.tsx", "Panel.tsx"], {
        Counter: "load",
        Panel: "media:(min-width: 600px)",
        StaticNote: "none",
      }),
    ).toEqual(["Counter.tsx", "Panel.tsx"]);
  });

  it("rejects an island missing from the server entry triggers", () => {
    expect(() => clientIslandFiles(["Counter.tsx"], {})).toThrow(
      'island "Counter" (Counter.tsx) has no declared hydrate trigger in the server entry',
    );
  });
});
