import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createStaticResolver, type StaticFileReader } from "../src/server/static-files.ts";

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
