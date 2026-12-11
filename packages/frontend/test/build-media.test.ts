import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";

const here = import.meta.dirname;
const miniMedia = join(here, "fixtures", "mini-media");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("buildApp with site, feeds, and images (mini-media)", () => {
  it("writes the sitemap, the feed, and the image variants, and renders srcset", async () => {
    const app = await copyFixture(miniMedia);
    const result = await buildApp(app);
    const dist = join(app, "dist");

    const sitemap = await readFile(join(dist, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("<loc>https://media.example.com/</loc>");
    expect(sitemap).toContain("<loc>https://media.example.com/about</loc>");
    expect(sitemap).not.toContain("404");
    expect(sitemap).not.toContain("decoy");

    const feedXml = await readFile(join(dist, "blog.xml"), "utf8");
    expect(feedXml).toContain("<title>mini media blog</title>");
    expect(feedXml).toContain("<link>https://media.example.com/posts/first</link>");
    expect(feedXml).toContain("<pubDate>Fri, 02 Jan 2026 03:04:05 GMT</pubDate>");
    expect(feedXml).toContain("<title>second &amp; &lt;post&gt;</title>");
    expect(feedXml).toContain('<guid isPermaLink="false">urn:mini-media:2</guid>');
    expect(feedXml).not.toContain("decoy");

    for (const file of ["hero.png", "hero-4w.png", "hero-4w.webp", "hero-8w.webp"]) {
      expect(existsSync(join(dist, "images", file))).toBe(true);
    }
    const webp = await readFile(join(dist, "images", "hero-4w.webp"));
    expect(new TextDecoder().decode(webp.subarray(0, 4))).toBe("RIFF");

    const indexHtml = await readFile(join(dist, "index.html"), "utf8");
    expect(indexHtml).toContain("<picture>");
    expect(indexHtml).toContain('srcset="/images/hero-4w.webp 4w, /images/hero-8w.webp 8w"');
    expect(indexHtml).toContain('srcset="/images/hero-4w.png 4w, /images/hero.png 8w"');
    expect(indexHtml).toContain('width="8"');
    expect(indexHtml).toContain('height="6"');

    expect(result.written).toContain("dist/sitemap.xml");
    expect(result.written).toContain("dist/blog.xml");
    expect(result.feedPaths).toEqual(["/blog.xml"]);
    expect(result.written).toContain("dist/images/hero-4w.webp");
    expect(result.written).toContain("dist/images/hero.png");
  }, 60_000);

  it("rejects two feeds declaring the same output path", async () => {
    const app = await copyFixture(miniMedia);
    await writeFile(
      join(app, "feeds", "dup.ts"),
      [
        'import { feed } from "@kamski-js/frontend";',
        "",
        "export default feed(",
        '  { link: "https://media.example.com", path: "/blog.xml", title: "dup" },',
        "  () => [],",
        ");",
        "",
      ].join("\n"),
    );
    await expect(buildApp(app)).rejects.toThrow("duplicate feed path: /blog.xml");
  }, 60_000);

  it("rejects a feed file whose default export is not a feed definition", async () => {
    const app = await copyFixture(miniMedia);
    await writeFile(join(app, "feeds", "bad.ts"), "export default { nope: true };\n");
    await expect(buildApp(app)).rejects.toThrow(
      "feed file bad.ts must default-export the result of feed()",
    );
  }, 60_000);

  it("does not generate a sitemap of its own when site is not configured", async () => {
    const app = await copyFixture(miniMedia);
    await writeFile(
      join(app, "kamski.config.ts"),
      [
        'import { defineConfig } from "../../../src/config.ts";',
        "",
        'export default defineConfig({ images: { widths: [4] }, title: "mini media" });',
        "",
      ].join("\n"),
    );
    await buildApp(app);
    expect(existsSync(join(app, "dist", "sitemap.xml"))).toBe(true);
    const sitemap = await readFile(join(app, "dist", "sitemap.xml"), "utf8");
    expect(sitemap).toContain("public decoy sitemap");
    const feedXml = await readFile(join(app, "dist", "blog.xml"), "utf8");
    expect(feedXml).toContain("<title>mini media blog</title>");
  }, 60_000);
});
