import { access, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createFileObjectStore } from "../src/object-store-file.ts";
import { createR2ObjectStore } from "../src/object-store-r2.ts";

const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "kamski-object-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { force: true, recursive: true })));
});

describe("file object store edges", () => {
  it("rejects a non-string or empty directory with the exact message", () => {
    const message = "file object store directory must be a non-empty string";
    expect(() => createFileObjectStore({ directory: 42 as unknown as string })).toThrow(TypeError);
    expect(() => createFileObjectStore({ directory: 42 as unknown as string })).toThrow(message);
    expect(() => createFileObjectStore({ directory: "" })).toThrow(message);
  });

  it("rejects invalid keys on head and delete", async () => {
    const store = createFileObjectStore({ directory: await tempDir() });
    await expect(store.head("../escape")).rejects.toThrow("relative path");
    await expect(store.delete("../escape")).rejects.toThrow("relative path");
  });

  it("preserves metadata and removes both files on delete", async () => {
    const dir = await tempDir(),
      store = createFileObjectStore({ directory: dir });
    await store.put("a/b.txt", "hello", { contentType: "text/plain", metadata: { tag: "x" } });
    await expect(store.head("a/b.txt")).resolves.toMatchObject({ metadata: { tag: "x" } });
    await store.delete("a/b.txt");
    await expect(access(join(dir, "objects", "a", "b.txt"))).rejects.toThrow();
    await expect(access(join(dir, "meta", "a", "b.txt.json"))).rejects.toThrow();
  });

  it("answers null when stored metadata has non-string fields", async () => {
    const dir = await tempDir(),
      store = createFileObjectStore({ directory: dir });
    await store.put("k", "v");
    await writeFile(
      join(dir, "meta", "k.json"),
      JSON.stringify({ contentType: "text/plain", etag: 42, metadata: {} }),
    );
    await expect(store.head("k")).resolves.toBeNull();
    await writeFile(
      join(dir, "meta", "k.json"),
      JSON.stringify({ contentType: "text/plain", etag: "e", metadata: { tag: 42 } }),
    );
    await expect(store.head("k")).resolves.toBeNull();
  });

  it("pages lists with truncation only beyond the limit", async () => {
    const store = createFileObjectStore({ directory: await tempDir() });
    await Promise.all(["a", "b", "c"].map(async (key) => store.put(key, key)));
    const page = await store.list({ limit: 2 });
    expect(page.objects.map((object) => object.key)).toEqual(["a", "b"]);
    expect(page.truncated).toBe(true);
    expect(page.cursor).toBe("b");
    const exact = await store.list({ limit: 3 });
    expect(exact.objects.map((object) => object.key)).toEqual(["a", "b", "c"]);
    expect(exact.truncated).toBe(false);
    expect(exact.cursor).toBeUndefined();
    const rest = await store.list({ cursor: "b", limit: 2 });
    expect(rest.objects.map((object) => object.key)).toEqual(["c"]);
    expect(rest.truncated).toBe(false);
  });

  it("follows symlinked directories when listing", async () => {
    const dir = await tempDir(),
      store = createFileObjectStore({ directory: dir });
    await store.put("real/file.txt", "x");
    await symlink(join(dir, "objects", "real"), join(dir, "objects", "link"), "dir");
    await mkdir(join(dir, "meta", "link"), { recursive: true });
    await writeFile(
      join(dir, "meta", "link", "file.txt.json"),
      JSON.stringify({ contentType: "text/plain", etag: "e", metadata: {} }),
    );
    const listed = await store.list();
    expect(listed.objects.map((object) => object.key)).toEqual(["link/file.txt", "real/file.txt"]);
  });

  it("propagates filesystem failures from put and delete", async () => {
    const dir = await tempDir(),
      store = createFileObjectStore({ directory: dir });
    await mkdir(join(dir, "objects", "blocked"), { recursive: true });
    await expect(store.put("blocked", "x")).rejects.toThrow();
    await expect(store.delete("blocked")).rejects.toThrow();
    await mkdir(join(dir, "meta", "metablocked.json"), { recursive: true });
    await expect(store.put("metablocked", "x")).rejects.toThrow();
    await expect(store.delete("metablocked")).rejects.toThrow();
    await writeFile(join(dir, "objects", "afile"), "x");
    await expect(store.put("afile/nested", "x")).rejects.toThrow();
    await writeFile(join(dir, "meta", "bfile"), "x");
    await expect(store.put("bfile/nested", "x")).rejects.toThrow();
  });
});

describe("r2 object store edges", () => {
  it("preserves metadata, passes put options and propagates delete failures", async () => {
    const seen: unknown[] = [];
    const bucket = {
      delete: async (): Promise<void> => {
        throw new Error("r2 delete failed");
      },
      get: async (): Promise<null> => null,
      head: async (): Promise<unknown> => ({
        customMetadata: { tag: "x" },
        etag: "e",
        httpMetadata: { contentType: "text/plain" },
        key: "k",
        size: 1,
      }),
      list: async (options: unknown): Promise<unknown> => {
        seen.push(options);
        return { cursor: undefined, objects: [], truncated: false };
      },
      put: async (key: string, _body: unknown, options: unknown): Promise<unknown> => {
        seen.push(options);
        return {
          customMetadata: { tag: "x" },
          etag: "e",
          httpMetadata: { contentType: "text/plain" },
          key,
          size: 1,
        };
      },
    };
    const store = createR2ObjectStore(bucket as never);
    await expect(store.head("k")).resolves.toMatchObject({ metadata: { tag: "x" } });
    await store.put("k", "v", { contentType: "text/plain", metadata: { tag: "x" } });
    expect(seen[0]).toEqual({
      customMetadata: { tag: "x" },
      httpMetadata: { contentType: "text/plain" },
    });
    await expect(store.delete("k")).rejects.toThrow("r2 delete failed");
    await store.list();
    expect(seen[1]).toEqual({ limit: 1000 });
    await store.list({ cursor: "c", limit: 5, prefix: "p" });
    expect(seen[2]).toEqual({ cursor: "c", limit: 5, prefix: "p" });
  });
});
