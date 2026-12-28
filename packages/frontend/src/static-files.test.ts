import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createStaticResolver, mimeTypeFor, type StaticFileReader } from "./server/static-files.ts";
import { applyStaticHeaders, parseHeadersFile } from "./routing/security-headers.ts";

const outDir = "/out";

function requestFor(path: string): Request {
  return new Request(`http://localhost${path}`);
}

function readerFor(files: Record<string, string>): { read: StaticFileReader; paths: string[] } {
  const paths: string[] = [];
  const read: StaticFileReader = async (path) => {
    paths.push(path);
    const body = files[path];
    await Promise.resolve();
    return body === undefined ? null : new TextEncoder().encode(body);
  };
  return { paths, read };
}

describe("createStaticResolver", () => {
  it("serves webp and xml files with their declared content types", async () => {
    const { read } = readerFor({
        [join(outDir, "pic.webp")]: "webp-bytes",
        [join(outDir, "doc.xml")]: "<doc/>",
      }),
      resolve = createStaticResolver(outDir, read);
    const webp = await resolve("/pic.webp", requestFor("/pic.webp"));
    expect(webp?.status).toBe(200);
    expect(webp?.headers.get("content-type")).toBe("image/webp");
    const xml = await resolve("/doc.xml", requestFor("/doc.xml"));
    expect(xml?.status).toBe(200);
    expect(xml?.headers.get("content-type")).toBe("application/xml; charset=utf-8");
  });
});

describe("mimeTypeFor", () => {
  it("names the content type of general static assets, case-insensitively", async () => {
    expect(mimeTypeFor("pic.avif")).toBe("image/avif");
    expect(mimeTypeFor("pic.GIF")).toBe("image/gif");
    expect(mimeTypeFor("font.woff2")).toBe("font/woff2");
    expect(mimeTypeFor("font.woff")).toBe("font/woff");
    expect(mimeTypeFor("font.ttf")).toBe("font/ttf");
    expect(mimeTypeFor("font.otf")).toBe("font/otf");
    expect(mimeTypeFor("clip.mp4")).toBe("video/mp4");
    expect(mimeTypeFor("clip.webm")).toBe("video/webm");
    expect(mimeTypeFor("song.mp3")).toBe("audio/mpeg");
    expect(mimeTypeFor("song.wav")).toBe("audio/wav");
    expect(mimeTypeFor("song.ogg")).toBe("audio/ogg");
    expect(mimeTypeFor("doc.pdf")).toBe("application/pdf");
    expect(mimeTypeFor("mod.wasm")).toBe("application/wasm");
    expect(mimeTypeFor("manifest.webmanifest")).toBe("application/manifest+json; charset=utf-8");
    expect(mimeTypeFor("mod.mjs")).toBe("text/javascript; charset=utf-8");
    expect(mimeTypeFor("data.csv")).toBe("text/csv; charset=utf-8");
    expect(mimeTypeFor("app.js.map")).toBe("application/json");
    expect(mimeTypeFor("photo.JPG")).toBe("image/jpeg");
    expect(mimeTypeFor("pic.bmp")).toBe("image/bmp");
    expect(mimeTypeFor("scan.tiff")).toBe("image/tiff");
    expect(mimeTypeFor("clip.mov")).toBe("video/quicktime");
    expect(mimeTypeFor("song.opus")).toBe("audio/opus");
    expect(mimeTypeFor("song.flac")).toBe("audio/flac");
    expect(mimeTypeFor("song.aac")).toBe("audio/aac");
    expect(mimeTypeFor("bundle.zip")).toBe("application/zip");
    expect(mimeTypeFor("bundle.tar.gz")).toBe("application/gzip");
    expect(mimeTypeFor("bundle.tar")).toBe("application/x-tar");
    expect(mimeTypeFor("scan.tif")).toBe("image/tiff");
    expect(mimeTypeFor("feed.rss")).toBe("application/rss+xml; charset=utf-8");
    expect(mimeTypeFor("feed.atom")).toBe("application/atom+xml; charset=utf-8");
    expect(mimeTypeFor("cursor.cur")).toBe("image/x-icon");
    expect(mimeTypeFor("archive.bin")).toBe("application/octet-stream");
    expect(mimeTypeFor("no-extension")).toBe("application/octet-stream");
    const { read } = readerFor({ [join(outDir, "pic.AVIF")]: "avif-bytes" }),
      resolve = createStaticResolver(outDir, read),
      avif = await resolve("/pic.AVIF", requestFor("/pic.AVIF"));
    expect(avif?.headers.get("content-type")).toBe("image/avif");
  });
});

describe("createStaticResolver assets", () => {
  it("caches generated JavaScript assets by chunk kind", async () => {
    const { read } = readerFor({
        [join(outDir, "assets/client.js")]: "loader",
        [join(outDir, "assets/pages/app.js")]: "page",
        [join(outDir, "assets/shared-AbC123.js")]: "shared",
        [join(outDir, "assets/style.css")]: "css",
      }),
      resolve = createStaticResolver(outDir, read);
    const loader = await resolve("/assets/client.js", requestFor("/assets/client.js"));
    expect(loader?.headers.get("cache-control")).toBe("public, max-age=3600");
    const page = await resolve("/assets/pages/app.js", requestFor("/assets/pages/app.js"));
    expect(page?.headers.get("cache-control")).toBe("public, max-age=3600");
    const shared = await resolve(
      "/assets/shared-AbC123.js",
      requestFor("/assets/shared-AbC123.js"),
    );
    expect(shared?.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const css = await resolve("/assets/style.css", requestFor("/assets/style.css"));
    expect(css?.headers.get("cache-control")).toBeNull();
  });

  it("probes each pathname only once across repeated requests", async () => {
    const { read, paths } = readerFor({ [join(outDir, "a.txt")]: "hello" }),
      resolve = createStaticResolver(outDir, read);
    const first = await resolve("/a.txt", requestFor("/a.txt"));
    expect(first?.status).toBe(200);
    const callsAfterFirst = paths.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    const second = await resolve("/a.txt", requestFor("/a.txt"));
    expect(second?.status).toBe(200);
    expect(paths.length).toBe(callsAfterFirst);
  });

  it("probes a repeated miss only once", async () => {
    const { read, paths } = readerFor({}),
      resolve = createStaticResolver(outDir, read);
    expect(await resolve("/missing.txt", requestFor("/missing.txt"))).toBeNull();
    const callsAfterFirst = paths.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    expect(await resolve("/missing.txt", requestFor("/missing.txt"))).toBeNull();
    expect(paths.length).toBe(callsAfterFirst);
  });

  it("probes the first candidate alone and only then the remaining two", async () => {
    const firstHit = readerFor({ [join(outDir, "a.txt")]: "hello" }),
      resolveFirst = createStaticResolver(outDir, firstHit.read);
    const hit = await resolveFirst("/a.txt", requestFor("/a.txt"));
    expect(hit?.status).toBe(200);
    expect(firstHit.paths).toEqual([join(outDir, "a.txt")]);
    const secondHit = readerFor({ [join(outDir, "about.html")]: "<p>about</p>" }),
      resolveSecond = createStaticResolver(outDir, secondHit.read);
    const about = await resolveSecond("/about", requestFor("/about"));
    expect(about?.status).toBe(200);
    expect(about?.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(about?.headers.get("referrer-policy")).toBe("same-origin");
    expect(secondHit.paths).toEqual([
      join(outDir, "about"),
      join(outDir, "about.html"),
      join(outDir, "about/index.html"),
    ]);
    const rootMiss = readerFor({}),
      resolveRoot = createStaticResolver(outDir, rootMiss.read);
    expect(await resolveRoot("/", requestFor("/"))).toBeNull();
    expect(rootMiss.paths).toEqual([join(outDir, "index.html")]);
  });

  it("serves svg files with a sandbox policy", async () => {
    const { read } = readerFor({ [join(outDir, "icon.svg")]: "<svg/>" }),
      resolve = createStaticResolver(outDir, read);
    const svg = await resolve("/icon.svg", requestFor("/icon.svg"));
    expect(svg?.headers.get("content-security-policy")).toBe("sandbox");
    expect(svg?.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("evicts by cached bytes and serves oversized files without caching them", async () => {
    const { read, paths } = readerFor({
        [join(outDir, "a.txt")]: "12345",
        [join(outDir, "b.txt")]: "12345",
        [join(outDir, "big.txt")]: "12345678901",
      }),
      resolve = createStaticResolver(outDir, read, { maxCacheBytes: 9 });
    expect((await resolve("/a.txt", requestFor("/a.txt")))?.status).toBe(200);
    expect((await resolve("/b.txt", requestFor("/b.txt")))?.status).toBe(200);
    const afterBoth = paths.length;
    expect((await resolve("/b.txt", requestFor("/b.txt")))?.status).toBe(200);
    expect(paths.length).toBe(afterBoth);
    expect((await resolve("/a.txt", requestFor("/a.txt")))?.status).toBe(200);
    expect(paths.length).toBeGreaterThan(afterBoth);
    const big = await resolve("/big.txt", requestFor("/big.txt"));
    expect(big?.status).toBe(200);
    expect(await big?.text()).toBe("12345678901");
    const afterBig = paths.length;
    expect((await resolve("/big.txt", requestFor("/big.txt")))?.status).toBe(200);
    expect(paths.length).toBeGreaterThan(afterBig);
    const evicting = readerFor({
        [join(outDir, "b.txt")]: "12345",
        [join(outDir, "c.txt")]: "12345",
      }),
      resolveEvicting = createStaticResolver(outDir, evicting.read, { maxCacheBytes: 9 });
    expect(await resolveEvicting("/missing.txt", requestFor("/missing.txt"))).toBeNull();
    expect((await resolveEvicting("/b.txt", requestFor("/b.txt")))?.status).toBe(200);
    expect((await resolveEvicting("/c.txt", requestFor("/c.txt")))?.status).toBe(200);
    const afterEvict = evicting.paths.length;
    expect((await resolveEvicting("/c.txt", requestFor("/c.txt")))?.status).toBe(200);
    expect(evicting.paths.length).toBe(afterEvict);
  });

  it("tolerates concurrent probes of the same pathname", async () => {
    const { read } = readerFor({ [join(outDir, "a.txt")]: "hello" }),
      resolve = createStaticResolver(outDir, read);
    const [one, two] = await Promise.all([
      resolve("/a.txt", requestFor("/a.txt")),
      resolve("/a.txt", requestFor("/a.txt")),
    ]);
    expect(one?.status).toBe(200);
    expect(two?.status).toBe(200);
    const [missOne, missTwo] = await Promise.all([
      resolve("/missing.txt", requestFor("/missing.txt")),
      resolve("/missing.txt", requestFor("/missing.txt")),
    ]);
    expect(missOne).toBeNull();
    expect(missTwo).toBeNull();
  });

  it("does not serve the platform _headers or _redirects files", async () => {
    const { read, paths } = readerFor({
        [join(outDir, "_headers")]: "/*\n\tX-Frame-Options: DENY\n",
        [join(outDir, "_redirects")]: "/old /new 301\n",
      }),
      resolve = createStaticResolver(outDir, read);
    expect(await resolve("/_headers", requestFor("/_headers"))).toBeNull();
    expect(await resolve("/_redirects", requestFor("/_redirects"))).toBeNull();
    expect(paths).toEqual([]);
  });
});

describe("createStaticResolver user header rules", () => {
  it("applies rules with splats, placeholders, detach, and managed withdrawal", async () => {
    const { read } = readerFor({
        [join(outDir, "guide.html")]: "<p>guide</p>",
        [join(outDir, "static", "deep", "style.css")]: "body{}",
        [join(outDir, "blog", "hello.txt")]: "hello",
      }),
      rules = parseHeadersFile(
        [
          "/static/*",
          "\tCache-Control: public, max-age=3600",
          "/blog/:slug.txt",
          "\tX-Slug: :slug",
          "/*.html",
          "\tX-Static-Page: yes",
          "\t! X-Frame-Options",
          "/guide",
          "\tReferrer-Policy: no-referrer",
        ].join("\n"),
      ),
      resolve = createStaticResolver(outDir, read, {
        csp: "default-src 'self'",
        rules,
      });
    const style = await resolve("/static/deep/style.css", requestFor("/static/deep/style.css"));
    expect(style?.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(style?.headers.get("referrer-policy")).toBeNull();
    const post = await resolve("/blog/hello.txt", requestFor("/blog/hello.txt"));
    expect(post?.headers.get("x-slug")).toBe("hello");
    const guide = await resolve("/guide", requestFor("/guide"));
    expect(guide?.headers.get("x-static-page")).toBe("yes");
    expect(guide?.headers.get("x-frame-options")).toBeNull();
    expect(guide?.headers.get("referrer-policy")).toBe("no-referrer");
    expect(guide?.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(guide?.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("applyStaticHeaders asset caching", () => {
  it("caches assets by default and leaves them uncached when caching is off", () => {
    const cached = applyStaticHeaders({
      csp: undefined,
      pathname: "/assets/shared-AbC123.js",
      response: new Response("shared", { headers: { "content-type": "text/javascript" } }),
      rules: [],
    });
    expect(cached.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const uncached = applyStaticHeaders({
      cacheAssets: false,
      csp: undefined,
      pathname: "/assets/shared-AbC123.js",
      response: new Response("shared", { headers: { "content-type": "text/javascript" } }),
      rules: [],
    });
    expect(uncached.headers.get("cache-control")).toBeNull();
  });
});

describe("applyStaticHeaders inferred content type", () => {
  it("replaces a generic asset content type before applying managed headers", () => {
    const response = applyStaticHeaders({
      assetPath: "products/index.html",
      csp: "default-src 'self'; block-all-mixed-content",
      pathname: "/products",
      response: new Response("<p>hi</p>", {
        headers: { "content-type": "application/octet-stream" },
      }),
      rules: [],
    });
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toContain("block-all-mixed-content");
    const missing = applyStaticHeaders({
      assetPath: "index.html",
      csp: "default-src 'self'",
      pathname: "/index.html",
      response: new Response(null),
      rules: [],
    });
    expect(missing.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });
});

describe("static header pattern cache", () => {
  it("keeps missing constructor placeholders and compiles many patterns", () => {
    const constructorRules = parseHeadersFile("/*\n  X-Value: :constructor\n");
    expect(
      applyStaticHeaders({
        csp: undefined,
        pathname: "/x",
        response: new Response("x"),
        rules: constructorRules,
      }).headers.get("x-value"),
    ).toBe(":constructor");
    const manyRules = parseHeadersFile(
      Array.from({ length: 130 }, (_, index) => `/p${index}\n  X-Index: ${index}`).join("\n"),
    );
    expect(
      applyStaticHeaders({
        csp: undefined,
        pathname: "/p129",
        response: new Response("x"),
        rules: manyRules,
      }).headers.get("x-index"),
    ).toBe("129");
  });
});
