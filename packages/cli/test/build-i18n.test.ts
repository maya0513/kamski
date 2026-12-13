import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { buildRuntimeApp, createRuntimeHandler } from "@kamski-js/frontend/internal";

import { startDevServer } from "../src/dev/dev.ts";
import { copyFixture, until } from "./fixture-helpers.ts";

function expectSearchSitemap(sitemap: string): void {
  expect(sitemap).toContain("<loc>https://example.com/search</loc>");
  expect(sitemap).toContain("<loc>https://example.com/ja/search</loc>");
  expect(sitemap).toContain(
    '<xhtml:link rel="alternate" hreflang="ja" href="https://example.com/ja/search"/>',
  );
}

describe("buildApp i18n fixture", () => {
  it("renders every locale with hreflang, sitemap alternates, and per-locale feeds", async () => {
    const app = await copyFixture("mini-i18n");
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "index.html"));
    await expectLocalizedAbout(app, result.written);
    expect(result.written).toContain(join("dist", "ja", "index.html"));
    expect(result.written).toContain(join("dist", "posts", "hello", "index.html"));
    expect(result.written).toContain(join("dist", "ja", "posts", "hello", "index.html"));
    expect(result.written).toContain(join("dist", "posts", "only-english", "index.html"));
    expect(result.written).not.toContain(join("dist", "ja", "posts", "only-english", "index.html"));
    expect(result.notes.join("\n")).toContain(
      'collection "posts" entry "only-english" has no ja version',
    );

    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain('<html lang="en">');
    expect(home).toContain("Hello Maya");
    expect(home).toContain("2 notes");
    expect(home).toContain('hreflang="ja" href="https://example.com/ja"');
    expect(home).toContain('hreflang="x-default" href="https://example.com/"');

    const jaHome = await readFile(join(app, "dist", "ja", "index.html"), "utf8");
    expect(jaHome).toContain('<html lang="ja">');
    expect(jaHome).toContain("こんにちは Maya");
    expect(jaHome).toContain("1 件のメモ");
    expect(jaHome).toContain("こんにちは記事");
    expect(jaHome).not.toContain("Only English");

    const jaPost = await readFile(join(app, "dist", "ja", "posts", "hello", "index.html"), "utf8");
    expect(jaPost).toContain("by まや");
    expect(jaPost).toContain('hreflang="en" href="https://example.com/posts/hello"');

    const onlyEnglish = await readFile(
      join(app, "dist", "posts", "only-english", "index.html"),
      "utf8",
    );
    expect(onlyEnglish).not.toContain('hreflang="ja"');

    const sitemap = await readFile(join(app, "dist", "sitemap.xml"), "utf8");
    expect(sitemap).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
    expect(sitemap).toContain("<loc>https://example.com/ja/posts/hello</loc>");
    expect(sitemap).toContain(
      '<xhtml:link rel="alternate" hreflang="ja" href="https://example.com/ja/posts/hello"/>',
    );
    expect(sitemap).not.toContain("https://example.com/ja/posts/only-english");
    expectSearchSitemap(sitemap);

    const feed = await readFile(join(app, "dist", "posts.xml"), "utf8");
    expect(feed).toContain("<language>en</language>");
    expect(feed).toContain("Posts: Hello post");
    const jaFeed = await readFile(join(app, "dist", "ja", "posts.xml"), "utf8");
    expect(jaFeed).toContain("<language>ja</language>");
    expect(jaFeed).toContain("記事: こんにちは記事");
    expect(jaFeed).toContain("https://example.com/ja/posts/hello");

    const generated = await readFile(join(app, ".kamski", "i18n.ts"), "utf8");
    expect(generated).toContain('export type Locale = "en" | "ja";');
    expect(generated).toContain('"greeting"');
    const types = await readFile(join(app, ".kamski", "types.d.ts"), "utf8");
    expect(types).toContain('export type Locale = "en" | "ja";');
    expect(types).toContain("LocalizedRoutePath");
  }, 60_000);

  it("serves SSR pages per locale and keeps the page cache apart by URL prefix", async () => {
    const app = await copyFixture("mini-i18n");
    await buildApp(app);
    const { runtimeApp } = await buildRuntimeApp(app);
    const handler = createRuntimeHandler(runtimeApp, async () => null);
    const en = await handler(new Request("http://localhost/search?q=river"));
    expect(en.status).toBe(200);
    const enHtml = await en.text();
    expect(enHtml).toContain('<html lang="en">');
    expect(enHtml).toContain("<h1>Search</h1>");
    const ja = await handler(new Request("http://localhost/ja/search?q=river"));
    const jaHtml = await ja.text();
    expect(jaHtml).toContain('<html lang="ja">');
    expect(jaHtml).toContain("<h1>検索</h1>");
    expect(jaHtml).toContain('hreflang="en"');
    const jaAgain = await handler(new Request("http://localhost/ja/search?q=river"));
    expect(await jaAgain.text()).toContain("<h1>検索</h1>");
    const prefixedDefault = await handler(new Request("http://localhost/en/search"));
    expect(prefixedDefault.status).toBe(404);
    expect(await prefixedDefault.text()).toContain("Not found");
    const missing = await handler(new Request("http://localhost/ja/nope"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("見つかりません");
  }, 60_000);

  it("fails the build when a translation is missing under the error policy", async () => {
    const app = await copyFixture("mini-i18n");
    await writeFile(join(app, "messages", "ja.ts"), 'export default { greeting: "やあ" };\n');
    await expect(buildApp(app)).rejects.toThrow('missing translation "home" for locale ja');
  }, 60_000);

  it("reports unused messages as a build note", async () => {
    const app = await copyFixture("mini-i18n");
    const en = await readFile(join(app, "messages", "en.ts"), "utf8");
    await writeFile(
      join(app, "messages", "en.ts"),
      en.replace('missing: "Not found",', 'missing: "Not found",\n  unusedKey: "Unused",'),
    );
    const ja = await readFile(join(app, "messages", "ja.ts"), "utf8");
    await writeFile(
      join(app, "messages", "ja.ts"),
      ja.replace(
        'missing: "見つかりません",',
        'missing: "見つかりません",\n  unusedKey: "未使用",',
      ),
    );
    const result = await buildApp(app);
    expect(result.notes.join("\n")).toContain('message "unusedKey" is defined but never used');
  }, 60_000);

  it("serves both locales in dev and rebuilds on dictionary changes", async () => {
    const app = await copyFixture("mini-i18n");
    const server = await startDevServer(app, { port: 0 });
    try {
      const en = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(await en.text()).toContain("Hello Maya");
      const ja = await fetch(`http://127.0.0.1:${server.port}/ja/`);
      const jaHtml = await ja.text();
      expect(jaHtml).toContain('<html lang="ja">');
      expect(jaHtml).toContain("こんにちは Maya");
      const jaSearch = await fetch(`http://127.0.0.1:${server.port}/ja/search?q=x`);
      expect(await jaSearch.text()).toContain("<h1>検索</h1>");
      const jaFeed = await fetch(`http://127.0.0.1:${server.port}/ja/posts.xml`);
      expect(await jaFeed.text()).toContain("<language>ja</language>");
      const prefixedDefault = await fetch(`http://127.0.0.1:${server.port}/en/`);
      expect(prefixedDefault.status).toBe(404);
      await writeFile(
        join(app, "messages", "ja.ts"),
        (await readFile(join(app, "messages", "ja.ts"), "utf8")).replace(
          "こんにちは {name}",
          "やあ {name}",
        ),
      );
      const rebuilt = await until(async () => {
        const response = await fetch(`http://127.0.0.1:${server.port}/ja/`);
        return (await response.text()).includes("やあ Maya");
      }, 30_000);
      expect(rebuilt).toBe(true);
    } finally {
      await server.close();
    }
  }, 90_000);
});

describe("i18n option combinations", () => {
  it("prefixes the default locale and falls back for missing content and messages", async () => {
    const app = await copyFixture("mini-i18n");
    const config = await readFile(join(app, "kamski.config.ts"), "utf8");
    await writeFile(
      join(app, "kamski.config.ts"),
      config
        .replace('missingContent: "notFound"', 'missingContent: "fallback"')
        .replace(
          'messageFormat: "icu"',
          'messageFormat: "icu",\n    missingTranslation: "fallback",\n    prefixDefaultLocale: true',
        ),
    );
    const ja = await readFile(join(app, "messages", "ja.ts"), "utf8");
    await writeFile(join(app, "messages", "ja.ts"), ja.replace(/.*greeting.*\n/u, ""));
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "en", "index.html"));
    expect(result.written).not.toContain(join("dist", "index.html"));
    expect(result.written).toContain(join("dist", "ja", "posts", "only-english", "index.html"));
    expect(result.notes.join("\n")).toContain('missing translation "greeting" for locale ja');
    const jaHome = await readFile(join(app, "dist", "ja", "index.html"), "utf8");
    expect(jaHome).toContain("Hello Maya");
    expect(jaHome).toContain('hreflang="en" href="https://example.com/en"');
    const jaFallback = await readFile(
      join(app, "dist", "ja", "posts", "only-english", "index.html"),
      "utf8",
    );
    expect(jaFallback).toContain("Only English");
    const { runtimeApp } = await buildRuntimeApp(app);
    const handler = createRuntimeHandler(runtimeApp, async () => null);
    expect((await handler(new Request("http://localhost/search"))).status).toBe(404);
    expect((await handler(new Request("http://localhost/en/search"))).status).toBe(200);
  }, 60_000);
});

describe("i18n declaration errors", () => {
  it("rejects a localized collection file without a locale suffix", async () => {
    const app = await copyFixture("mini-i18n");
    await rename(
      join(app, "content", "posts", "hello.ja.md"),
      join(app, "content", "posts", "hello.md"),
    );
    await expect(buildApp(app)).rejects.toThrow("must end with a declared locale");
  }, 60_000);

  it("rejects localized collections without an i18n declaration", async () => {
    const app = await copyFixture("mini-i18n");
    const config = await readFile(join(app, "kamski.config.ts"), "utf8");
    await writeFile(join(app, "kamski.config.ts"), config.replace(/ {2}i18n: \{[^}]*\},\n/u, ""));
    await expect(buildApp(app)).rejects.toThrow("declares localized: true but");
  }, 60_000);

  it("rejects duplicate localized entries", async () => {
    const app = await copyFixture("mini-i18n");
    await writeFile(join(app, "content", "authors", "maya.en.yaml"), "name: Maya\n");
    await expect(buildApp(app)).rejects.toThrow("duplicate entry id");
  }, 60_000);

  it("rejects a route starting with a locale segment", async () => {
    const app = await copyFixture("mini-i18n");
    await writeFile(
      join(app, "routes", "ja.tsx"),
      "export default function JaPage() { return <main>ja</main>; }\n",
    );
    await expect(buildApp(app)).rejects.toThrow("reserved for locale prefixes");
  }, 60_000);

  it("builds a non-localized collection beside localized ones", async () => {
    const app = await copyFixture("mini-i18n");
    await mkdir(join(app, "content", "tags"), { recursive: true });
    await writeFile(
      join(app, "content", "tags", "winter.json"),
      JSON.stringify({ label: "Winter" }),
    );
    const declaration = await readFile(join(app, "kamski.content.ts"), "utf8");
    await writeFile(
      join(app, "kamski.content.ts"),
      declaration.replace(
        "});",
        '  tags: defineCollection({ dir: "content/tags", schema: v.object({ label: v.string() }), type: "data" }),\n});',
      ),
    );
    const result = await buildApp(app);
    expect(result.notes.join("\n")).not.toContain('collection "tags"');
    const generated = await readFile(join(app, ".kamski", "content.ts"), "utf8");
    expect(generated).toContain("winter");
  }, 60_000);
});

async function expectLocalizedAbout(app: string, written: string[]): Promise<void> {
  expect(written).toContain(join("dist", "about", "index.html"));
  expect(written).toContain(join("dist", "ja", "about", "index.html"));
  const about = await readFile(join(app, "dist", "about", "index.html"), "utf8");
  expect(about).toContain("<title>About this site</title>");
  expect(about).toContain("Written in English.");
  expect(about).toContain('hreflang="ja" href="https://example.com/ja/about"');
  const jaAbout = await readFile(join(app, "dist", "ja", "about", "index.html"), "utf8");
  expect(jaAbout).toContain("<title>このサイトについて</title>");
  expect(jaAbout).toContain("日本語で書かれています。");
}
