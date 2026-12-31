import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { buildUrl } from "./client/api-url.ts";
import { clearCsrfToken, readCsrfToken } from "./client/csrf-cookie.ts";
import { createStaticHitCache } from "./server/static-cache.ts";
import { createStaticResolver, type StaticFileReader } from "./server/static-files.ts";

describe("buildUrl", () => {
  it("keeps dots inside a param segment", () => {
    expect(buildUrl(undefined, "/files/[name]", { params: { name: "a.b" } })).toBe("/files/a.b");
    expect(buildUrl(undefined, "/files/[name]", { params: { name: ".." } })).toBe("/files/%2E%2E");
  });

  it("treats a bracketed name with a suffix as a literal segment", () => {
    expect(buildUrl(undefined, "/files/[name].json", { params: { name: "a" } })).toBe(
      "/files/[name].json",
    );
  });

  it("strips every trailing slash from the base url", () => {
    expect(buildUrl("https://example.com///", "/api/items")).toBe("https://example.com/api/items");
    expect(buildUrl("https://example.com/", "/api/items")).toBe("https://example.com/api/items");
  });
});

describe("csrf cookie", () => {
  const stub = { cookie: "" };

  function installDocument(cookie: string): void {
    stub.cookie = cookie;
    Object.defineProperty(globalThis, "document", { configurable: true, value: stub });
  }

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "document");
  });

  it("ignores a cookie segment without an equals sign", () => {
    installDocument("kamski_csrfx");
    expect(readCsrfToken()).toBeNull();
  });

  it("reads a one-character cookie name", () => {
    installDocument("a=token");
    expect(readCsrfToken("a")).toBe("token");
  });

  it("clears a plain cookie without the Secure attribute", () => {
    installDocument("kamski_csrf=token");
    clearCsrfToken();
    expect(stub.cookie).toBe("kamski_csrf=; Max-Age=0; Path=/");
  });

  it("clears a __Host- cookie with the Secure attribute", () => {
    installDocument("__Host-csrf=token");
    clearCsrfToken("__Host-csrf");
    expect(stub.cookie).toBe("__Host-csrf=; Max-Age=0; Path=/; Secure");
  });
});

describe("static hit cache", () => {
  it("keeps the previous entry when an oversized hit is stored", () => {
    const cache = createStaticHitCache(100),
      small = { body: new Uint8Array(10) };
    cache.store("/a.txt", small);
    cache.store("/a.txt", { body: new Uint8Array(200) });
    expect(cache.get("/a.txt")).toBe(small);
  });
});

describe("static resolver cache order", () => {
  it("touches a cached hit so it survives eviction", async () => {
    const files: Record<string, string> = {
        [join("/out", "a.txt")]: "aaaaaaaaaa",
        [join("/out", "b.txt")]: "bbbbbbbbbb",
        [join("/out", "c.txt")]: "cccccccccc",
      },
      reads: string[] = [],
      read: StaticFileReader = async (path) => {
        reads.push(path);
        await Promise.resolve();
        const body = files[path];
        return body === undefined ? null : new TextEncoder().encode(body);
      },
      resolve = createStaticResolver("/out", read, { maxCacheBytes: 25 }),
      request = new Request("http://localhost/");
    await resolve("/a.txt", request);
    await resolve("/b.txt", request);
    await resolve("/a.txt", request);
    await resolve("/c.txt", request);
    const readsBefore = reads.length;
    await resolve("/a.txt", request);
    expect(reads.length).toBe(readsBefore);
    await resolve("/b.txt", request);
    expect(reads.length).toBeGreaterThan(readsBefore);
  });
});
