import { copyFile, mkdtemp, readFile, rm, symlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createMemoryObjectStore } from "./index.ts";
import { createR2ObjectStore } from "./r2.ts";
import {
  r2Binding,
  type ObjectStore,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type R2ObjectLike,
} from "@kamski-js/core";
import { createFileObjectStore } from "./node.ts";

async function exerciseStore(store: ObjectStore): Promise<void> {
  const put = await store.put("photos/a.txt", "hello", {
    contentType: "text/plain",
    metadata: { owner: "maya" },
  });
  expect(put).toMatchObject({
    contentType: "text/plain",
    key: "photos/a.txt",
    metadata: { owner: "maya" },
    size: 5,
  });
  expect(put.etag).toMatch(/^[0-9a-f]{64}$/u);
  await store.put("photos/b.bin", new Uint8Array([1, 2, 3]));
  await store.put("notes/c.txt", new Blob(["note"]));
  await store.put("notes/d.txt", new TextEncoder().encode("data").buffer);
  const got = await store.get("photos/a.txt");
  expect(got?.object.key).toBe("photos/a.txt");
  await expect(got?.bytes()).resolves.toEqual(new TextEncoder().encode("hello"));
  const streamed = await new Response(got?.stream()).text();
  expect(streamed).toBe("hello");
  await expect(store.head("photos/b.bin")).resolves.toMatchObject({
    contentType: "application/octet-stream",
    size: 3,
  });
  await expect(store.get("missing.txt")).resolves.toBeNull();
  await expect(store.head("missing.txt")).resolves.toBeNull();
  const page = await store.list({ limit: 2, prefix: "photos/" });
  expect(page.objects.map((object) => object.key)).toEqual(["photos/a.txt", "photos/b.bin"]);
  expect(page.truncated).toBe(false);
  const first = await store.list({ limit: 2 });
  expect(first.truncated).toBe(true);
  expect(first.cursor).toBe("notes/d.txt");
  const rest = await store.list({ cursor: first.cursor, limit: 2 });
  expect(rest.objects.map((object) => object.key)).toEqual(["photos/a.txt", "photos/b.bin"]);
  expect(rest.truncated).toBe(false);
  await store.delete("photos/a.txt");
  await expect(store.head("photos/a.txt")).resolves.toBeNull();
  await store.delete("photos/a.txt");
}

describe("object store list pagination", () => {
  it("pages in key order across case differences", async () => {
    const store = createMemoryObjectStore();
    await store.put("a", "1");
    await store.put("B", "2");
    const first = await store.list({ limit: 1 });
    expect(first.objects.map((object) => object.key)).toEqual(["B"]);
    const rest = await store.list({ cursor: first.cursor, limit: 1 });
    expect(rest.objects.map((object) => object.key)).toEqual(["a"]);
    expect(rest.truncated).toBe(false);
  });
});

describe("memory object store", () => {
  it("stores, reads, lists, and deletes objects", async () => {
    await exerciseStore(createMemoryObjectStore());
  });

  it("bounds entries and validates declarations", async () => {
    const store = createMemoryObjectStore({ maxEntries: 2 });
    await store.put("a", "1");
    await store.put("b", "2");
    await store.put("c", "3");
    await expect(store.head("a")).resolves.toBeNull();
    await store.put("b", "changed");
    await expect((await store.get("b"))?.bytes()).resolves.toEqual(
      new TextEncoder().encode("changed"),
    );
    expect(() => createMemoryObjectStore({ maxEntries: 0 })).toThrow("positive integer");
    await expect(store.put("../escape", "x")).rejects.toThrow("object key must be");
    await expect(store.put("/absolute", "x")).rejects.toThrow("object key must be");
    await expect(store.put("a//b", "x")).rejects.toThrow("object key must be");
    await expect(store.put("a/./b", "x")).rejects.toThrow("object key must be");
    await expect(store.put("", "x")).rejects.toThrow("object key must be");
    await expect(store.put(String.raw`a\b`, "x")).rejects.toThrow("object key must be");
    await expect(store.put("a\0b", "x")).rejects.toThrow("object key must be");
    await expect(store.put("a".repeat(1025), "x")).rejects.toThrow("object key must be");
    await expect(store.get("../escape")).rejects.toThrow("object key must be");
    await expect(store.put("ok", 42 as never)).rejects.toThrow("object body must be");
    await expect(store.put("ok", "x", { contentType: "" })).rejects.toThrow(
      "contentType must be a non-empty string",
    );
    await expect(store.put("ok", "x", { metadata: [] as never })).rejects.toThrow(
      "metadata must be an object",
    );
    await expect(store.put("ok", "x", { metadata: { "": "v" } })).rejects.toThrow(
      "metadata must map names to strings",
    );
    await expect(store.put("ok", "x", { metadata: { k: 1 as never } })).rejects.toThrow(
      "metadata must map names to strings",
    );
    await expect(store.list({ limit: 0 })).rejects.toThrow("list limit must be");
    await expect(store.list({ limit: 1001 })).rejects.toThrow("list limit must be");
  });
});

function fakeR2(): R2BucketLike & { failPut: boolean } {
  const entries = new Map<string, { object: R2ObjectLike; bytes: Uint8Array }>();
  const bucket: R2BucketLike & { failPut: boolean } = {
    failPut: false,
    delete: async (key) => {
      entries.delete(key);
    },
    get: async (key): Promise<R2ObjectBodyLike | null> => {
      const entry = entries.get(key);
      if (entry === undefined) {
        return null;
      }
      return {
        ...entry.object,
        arrayBuffer: async () => new Uint8Array(entry.bytes).buffer,
        body: new Response(entry.bytes as BodyInit).body as ReadableStream<Uint8Array>,
      };
    },
    head: async (key) => entries.get(key)?.object ?? null,
    list: async (options = {}) => {
      const keys = [...entries.keys()]
          .filter((key) => key.startsWith(options.prefix ?? "") && key > (options.cursor ?? ""))
          .toSorted(),
        page = keys.slice(0, options.limit ?? 1000),
        truncated = keys.length > page.length;
      return {
        ...(truncated ? { cursor: String(page.at(-1)) } : {}),
        objects: page.flatMap((key) => {
          const entry = entries.get(key);
          return entry === undefined ? [] : [entry.object];
        }),
        truncated,
      };
    },
    put: async (key, value, options) => {
      if (bucket.failPut) {
        return null;
      }
      const object: R2ObjectLike = {
        customMetadata: options?.customMetadata,
        etag: "r2-etag",
        httpMetadata: options?.httpMetadata,
        key,
        size: value.length,
      };
      entries.set(key, { bytes: new Uint8Array(value), object });
      return object;
    },
  };
  return bucket;
}

describe("r2 object store", () => {
  it("adapts an R2 bucket to the object store seam", async () => {
    const bucket = fakeR2(),
      store = createR2ObjectStore(bucket);
    const put = await store.put("photos/a.txt", "hello", { contentType: "text/plain" });
    expect(put.etag).toBe("r2-etag");
    await store.put("photos/b.txt", "world");
    await store.put("notes/c.txt", "note");
    const got = await store.get("photos/a.txt");
    await expect(got?.bytes()).resolves.toEqual(new TextEncoder().encode("hello"));
    await expect(new Response(got?.stream()).text()).resolves.toBe("hello");
    await expect(store.head("photos/b.txt")).resolves.toMatchObject({
      contentType: "application/octet-stream",
    });
    await expect(store.get("missing")).resolves.toBeNull();
    await expect(store.head("missing")).resolves.toBeNull();
    const page = await store.list({ limit: 1, prefix: "photos/" });
    expect(page.truncated).toBe(true);
    expect(page.cursor).toBe("photos/a.txt");
    const rest = await store.list({ cursor: page.cursor, prefix: "photos/" });
    expect(rest.objects.map((object) => object.key)).toEqual(["photos/b.txt"]);
    expect(rest.truncated).toBe(false);
    const all = await store.list();
    expect(all.objects).toHaveLength(3);
    await store.delete("photos/a.txt");
    await expect(store.head("photos/a.txt")).resolves.toBeNull();
    bucket.failPut = true;
    await expect(store.put("x", "y")).rejects.toThrow("did not store");
  });

  it("defaults content type and metadata for bare R2 objects", async () => {
    const bare: R2BucketLike = {
      delete: async () => {},
      get: async () => null,
      head: async (key) => ({ etag: "e", key, size: 1 }),
      list: async () => ({ objects: [{ etag: "e", key: "a", size: 1 }], truncated: false }),
      put: async (key) => ({ etag: "e", key, size: 1 }),
    };
    const store = createR2ObjectStore(bare);
    await expect(store.head("a")).resolves.toMatchObject({
      contentType: "application/octet-stream",
      metadata: {},
    });
    await expect(store.list()).resolves.toMatchObject({ truncated: false });
    await expect(store.put("a", "x")).resolves.toMatchObject({ metadata: {} });
  });

  it("reads the bucket from a declared binding", () => {
    const bucket = fakeR2();
    expect(r2Binding({ PHOTOS: bucket }, "PHOTOS")).toBe(bucket);
    expect(() => r2Binding({}, "PHOTOS")).toThrow("declare it in defineServer bindings");
    expect(() => r2Binding(null, "PHOTOS")).toThrow("declare it in defineServer bindings");
    expect(() => r2Binding({ PHOTOS: { put: () => {} } }, "PHOTOS")).toThrow(
      "declare it in defineServer bindings",
    );
  });
});

describe("file object store", () => {
  it("stores objects under a directory", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kamski-storage-"));
    try {
      await exerciseStore(createFileObjectStore({ directory }));
      await expect(readFile(join(directory, "objects", "photos", "b.bin"))).resolves.toEqual(
        Buffer.from([1, 2, 3]),
      );
      const reopened = createFileObjectStore({ directory });
      await expect(reopened.head("notes/c.txt")).resolves.toMatchObject({ size: 4 });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("answers null for missing and corrupt entries", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kamski-storage-"));
    try {
      const store = createFileObjectStore({ directory });
      await expect(store.list()).resolves.toEqual({ objects: [], truncated: false });
      await store.put("a.txt", "hello");
      await writeFile(join(directory, "meta", "a.txt.json"), "not json");
      await expect(store.head("a.txt")).resolves.toBeNull();
      await expect(store.get("a.txt")).resolves.toBeNull();
      await writeFile(
        join(directory, "meta", "a.txt.json"),
        JSON.stringify({ contentType: 1, etag: "x", metadata: {} }),
      );
      await expect(store.head("a.txt")).resolves.toBeNull();
      await writeFile(
        join(directory, "meta", "a.txt.json"),
        JSON.stringify({ contentType: "text/plain", etag: "x", metadata: null }),
      );
      await expect(store.head("a.txt")).resolves.toBeNull();
      await store.put("b.txt", "world");
      await rm(join(directory, "objects", "b.txt"));
      await expect(store.head("b.txt")).resolves.toBeNull();
      await expect(store.get("b.txt")).resolves.toBeNull();
      await store.put("dir.txt", "x");
      await rm(join(directory, "objects", "dir.txt"));
      await mkdir(join(directory, "objects", "dir.txt"), { recursive: true });
      await expect(store.get("dir.txt")).resolves.toBeNull();
      await store.put("real/a.txt", "linked");
      await symlink(join(directory, "objects", "real"), join(directory, "objects", "link"));
      await mkdir(join(directory, "meta", "link"), { recursive: true });
      await copyFile(
        join(directory, "meta", "real", "a.txt.json"),
        join(directory, "meta", "link", "a.txt.json"),
      );
      const linked = await store.list({ prefix: "link/" });
      expect(linked.objects.map((object) => object.key)).toEqual(["link/a.txt"]);
      await mkdir(join(directory, "objects", "orphan"), { recursive: true });
      await writeFile(join(directory, "objects", "orphan", "c.txt"), "orphan");
      const listed = await store.list();
      expect(listed.objects.map((object) => object.key)).toEqual(["link/a.txt", "real/a.txt"]);
      expect(() => createFileObjectStore({ directory: "" })).toThrow("non-empty string");
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});

describe("file object store concurrency", () => {
  it("never pairs one concurrent writer's body with another's metadata", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kamski-storage-"));
    try {
      const store = createFileObjectStore({ directory });
      const large = "a".repeat(200_000);
      const small = "b".repeat(10);
      const readConsistent = async (): Promise<boolean> => {
        const got = await store.get("k");
        if (got === null) {
          return true;
        }
        const text = new TextDecoder().decode(await got.bytes());
        return (
          (text === large &&
            got.object.contentType === "text/a" &&
            got.object.metadata["which"] === "a" &&
            got.object.size === large.length) ||
          (text === small &&
            got.object.contentType === "text/b" &&
            got.object.metadata["which"] === "b" &&
            got.object.size === small.length)
        );
      };
      const operations = Array.from({ length: 25 }, async (_unused, index) => {
        if (index % 5 === 4) {
          return readConsistent();
        }
        return index % 2 === 0
          ? store.put("k", large, { contentType: "text/a", metadata: { which: "a" } })
          : store.put("k", small, { contentType: "text/b", metadata: { which: "b" } });
      });
      const results = await Promise.all(operations);
      expect(results.filter((result) => typeof result === "boolean")).toEqual([
        true,
        true,
        true,
        true,
        true,
      ]);
      const got = await store.get("k");
      if (got === null) {
        throw new Error("expected the stored object");
      }
      const text = new TextDecoder().decode(await got.bytes());
      expect(text === large || text === small).toBe(true);
      expect(got.object.size).toBe(text.length);
      expect(got.object.metadata["which"]).toBe(text === large ? "a" : "b");
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("serializes a delete racing a put of the same key", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kamski-storage-"));
    try {
      const store = createFileObjectStore({ directory });
      await store.put("k", "before");
      await Promise.all([store.put("k", "x".repeat(100_000)), store.delete("k")]);
      await expect(store.get("k")).resolves.toBeNull();
      await Promise.all([store.delete("k"), store.put("k", "after")]);
      const got = await store.get("k");
      if (got === null) {
        throw new Error("expected the stored object");
      }
      await expect(got.bytes()).resolves.toEqual(new TextEncoder().encode("after"));
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("keeps serving a key after a failed operation on it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kamski-storage-"));
    try {
      const store = createFileObjectStore({ directory });
      const failed = store.put("k", 42 as never);
      const queued = store.put("k", "recovered");
      await expect(failed).rejects.toThrow("object body must be");
      await expect(queued).resolves.toMatchObject({ key: "k", size: 9 });
      const got = await store.get("k");
      if (got === null) {
        throw new Error("expected the stored object");
      }
      await expect(got.bytes()).resolves.toEqual(new TextEncoder().encode("recovered"));
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("keeps a __proto__ metadata entry in memory and file stores", async () => {
    const metadata = Object.fromEntries([
      ["__proto__", "kept"],
      ["owner", "maya"],
    ]);
    const memory = createMemoryObjectStore();
    const memoryPut = await memory.put("k", "v", { metadata });
    expect(Object.hasOwn(memoryPut.metadata, "__proto__")).toBe(true);
    expect(memoryPut.metadata["__proto__"]).toBe("kept");
    expect((await memory.head("k"))?.metadata["__proto__"]).toBe("kept");
    const directory = await mkdtemp(join(tmpdir(), "kamski-storage-"));
    try {
      const file = createFileObjectStore({ directory });
      const filePut = await file.put("k", "v", { metadata });
      expect(filePut.metadata["__proto__"]).toBe("kept");
      const head = await file.head("k");
      expect(Object.hasOwn(head?.metadata ?? {}, "__proto__")).toBe(true);
      expect(head?.metadata["__proto__"]).toBe("kept");
      expect(Object.getPrototypeOf(head?.metadata)).toBe(Object.prototype);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
