import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";

const here = import.meta.dirname;
const miniMedia = join(here, "fixtures", "mini-media");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

async function until(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  if (await check()) {
    return true;
  }
  if (timeoutMs <= 0) {
    return false;
  }
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 250);
  });
  return until(check, timeoutMs - 250);
}

describe("dev server with feeds and images (mini-media)", () => {
  let server: DevServer;
  let app = "";
  let base = "";
  beforeAll(async () => {
    app = await copyFixture(miniMedia);
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves the generated feed and images, and renders srcset in pages", async () => {
    const feedRes = await fetch(`${base}/blog.xml`);
    expect(feedRes.status).toBe(200);
    expect(feedRes.headers.get("content-type")).toContain("application/rss+xml");
    const feedXml = await feedRes.text();
    expect(feedXml).toContain("<title>mini media blog</title>");
    expect(feedXml).toContain("<link>https://media.example.com/posts/first</link>");

    const original = await fetch(`${base}/images/hero.png`);
    expect(original.status).toBe(200);
    expect(original.headers.get("content-type")).toContain("image/png");
    const variant = await fetch(`${base}/images/hero-4w.webp`);
    expect(variant.status).toBe(200);
    expect(variant.headers.get("content-type")).toContain("image/webp");

    const home = await fetch(`${base}/`);
    const html = await home.text();
    expect(html).toContain("<picture>");
    expect(html).toContain('srcset="/images/hero-4w.webp 4w, /images/hero-8w.webp 8w"');
  });

  it("re-renders the feed when its declaration changes", async () => {
    const feedFile = join(app, "feeds", "blog.ts");
    const source = await readFile(feedFile, "utf8");
    await writeFile(feedFile, source.replace("mini media blog", "renamed blog"));
    const updated = await until(async () => {
      const res = await fetch(`${base}/blog.xml`);
      return (await res.text()).includes("<title>renamed blog</title>");
    }, 20_000);
    expect(updated).toBe(true);
  });

  it("regenerates image variants when a source image changes", async () => {
    const wide = await readFile(join(miniMedia, "images-alt", "hero.png"));
    await writeFile(join(app, "images", "hero.png"), wide);
    // ページの srcset が新しいマニフェストに切り替わるまで待つ
    // （staging の生成物は再ビルドの途中で先に現れるため）。
    const updated = await until(async () => {
      const res = await fetch(`${base}/`);
      return (await res.text()).includes("/images/hero-12w.webp 12w");
    }, 20_000);
    expect(updated).toBe(true);
    const variant = await fetch(`${base}/images/hero-12w.webp`);
    expect(variant.status).toBe(200);
  });
});
