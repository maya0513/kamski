import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { deserialize, serialize } from "./serializer.ts";
import { createStaticResolver, type StaticFileReader } from "./server/static-files.ts";

const invalid =
  "encoded value does not match the serializer format: the payload was not produced by serialize(), or it was truncated";

describe("serializer decode edges", () => {
  it("rejects odd flat item lists", () => {
    expect(() => deserialize('["obj2",0,["a"]]')).toThrow(invalid);
    expect(() => deserialize('["map2",0,["a"]]')).toThrow(invalid);
  });

  it("rejects odd flat item lists before decoding any entry", () => {
    let signals = 0;
    const createSignal = (inner: unknown): unknown => {
      signals += 1;
      return inner;
    };
    expect(() => deserialize('["obj2",0,["a",["signal",1],"b"]]', { createSignal })).toThrow(
      invalid,
    );
    expect(() => deserialize('["map2",0,[["signal",1]]]', { createSignal })).toThrow(invalid);
    expect(signals).toBe(0);
  });

  it("defines __proto__ as an own writable enumerable configurable property", () => {
    const value = deserialize('["obj2",0,["__proto__",1,"a",2]]') as Record<string, unknown>;
    expect(Object.getOwnPropertyDescriptor(value, "__proto__")).toEqual({
      configurable: true,
      enumerable: true,
      value: 1,
      writable: true,
    });
    expect(Object.keys(value)).toEqual(["__proto__", "a"]);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
  });

  it("counts depth through array, object, and map entries", () => {
    const message = "encoded nesting exceeds the serializer max depth of 1";
    expect(() => deserialize('["arr",0,[["arr",1,[1]]]]', { maxDepth: 1 })).toThrow(message);
    expect(() => deserialize('["obj2",0,["a",["obj2",1,["b",1]]]]', { maxDepth: 1 })).toThrow(
      message,
    );
    expect(() => deserialize('["map2",0,[["arr",1,[1]],2]]', { maxDepth: 1 })).toThrow(message);
    expect(() => deserialize('["map2",0,[1,["arr",1,[2]]]]', { maxDepth: 1 })).toThrow(message);
  });

  it("rejects a negative ref id as malformed", () => {
    expect(() => deserialize('["ref",-1]')).toThrow(invalid);
  });

  it("does not take the plain-json path for a nested Date", () => {
    expect(serialize({ at: new Date(0) })).toBe('["obj2",0,["at",["date",0]]]');
  });

  it("detects a repeated object past the seen-set threshold", () => {
    const shared = { shared: true };
    const items: unknown[] = Array.from({ length: 200 }, (_, index) => ({ index }));
    items.push(shared, shared);
    const text = serialize(items);
    expect(text.startsWith('["json"')).toBe(false);
    const back = deserialize(text) as unknown[];
    expect(back[200]).toBe(back[201]);
  });
});

function countingReader(files: Record<string, string>): {
  paths: string[];
  read: StaticFileReader;
} {
  const paths: string[] = [];
  const read: StaticFileReader = async (path) => {
    paths.push(path);
    await Promise.resolve();
    const body = files[path];
    return body === undefined ? null : new TextEncoder().encode(body);
  };
  return { paths, read };
}

describe("static resolver edges", () => {
  const request = new Request("http://localhost/");
  it("serves every declared mime type exactly", async () => {
    const expected: Record<string, string> = {
      css: "text/css; charset=utf-8",
      html: "text/html; charset=utf-8",
      ico: "image/x-icon",
      jpeg: "image/jpeg",
      jpg: "image/jpeg",
      js: "text/javascript; charset=utf-8",
      json: "application/json",
      md: "text/plain; charset=utf-8",
      png: "image/png",
      svg: "image/svg+xml",
      txt: "text/plain; charset=utf-8",
      webp: "image/webp",
      xml: "application/xml; charset=utf-8",
    };
    const files: Record<string, string> = {};
    for (const ext of Object.keys(expected)) {
      files[join("/out", `file.${ext}`)] = ext;
    }
    const { read } = countingReader(files);
    const resolve = createStaticResolver("/out", read);
    const responses = await Promise.all(
      Object.keys(expected).map(async (ext) => resolve(`/file.${ext}`, request)),
    );
    for (const [index, type] of Object.values(expected).entries()) {
      expect(responses[index]?.headers.get("content-type")).toBe(type);
    }
  });

  it("falls through to the directory index candidate", async () => {
    const { read } = countingReader({ [join("/out", "x/index.html")]: "index" });
    const resolve = createStaticResolver("/out", read);
    const response = await resolve("/x", request);
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("index");
  });

  it("caches a file of exactly the byte budget and larger files under the default", async () => {
    const exact = countingReader({ [join("/out", "a.txt")]: "0123456789" });
    const resolveExact = createStaticResolver("/out", exact.read, { maxCacheBytes: 10 });
    await resolveExact("/a.txt", request);
    await resolveExact("/a.txt", request);
    expect(exact.paths).toHaveLength(1);

    const big = countingReader({ [join("/out", "big.txt")]: "x".repeat(40_000) });
    const resolveBig = createStaticResolver("/out", big.read);
    await resolveBig("/big.txt", request);
    await resolveBig("/big.txt", request);
    expect(big.paths).toHaveLength(1);
  });

  it("counts concurrent stores of one pathname once", async () => {
    const { paths, read } = countingReader({
      [join("/out", "a.txt")]: "0123456789",
      [join("/out", "b.txt")]: "0123456789",
    });
    const resolve = createStaticResolver("/out", read, { maxCacheBytes: 25 });
    await Promise.all([resolve("/a.txt", request), resolve("/a.txt", request)]);
    await resolve("/b.txt", request);
    const before = paths.length;
    await resolve("/a.txt", request);
    expect(paths).toHaveLength(before);
  });

  it("evicts the oldest entry past the entry cap", async () => {
    const paths: string[] = [];
    const read: StaticFileReader = async (path) => {
      paths.push(path);
      await Promise.resolve();
      return new TextEncoder().encode("x");
    };
    const resolve = createStaticResolver("/out", read);
    let chain = Promise.resolve();
    for (let index = 0; index < 513; index += 1) {
      chain = chain.then(async () => {
        await resolve(`/f${index}.txt`, request);
      });
    }
    await chain;
    const before = paths.length;
    await resolve("/f512.txt", request);
    expect(paths).toHaveLength(before);
    await resolve("/f0.txt", request);
    expect(paths.length).toBeGreaterThan(before);
  });
});
