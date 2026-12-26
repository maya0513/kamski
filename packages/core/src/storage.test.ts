import { describe, expect, it } from "vite-plus/test";
import { defineDeferredObjectStore, type ObjectStore, type StoredObject } from "./storage.ts";

function fakeObjectStore(): ObjectStore {
  const objects = new Map<string, { object: StoredObject; bytes: Uint8Array }>();
  return {
    scope: "process",
    delete: async (key) => {
      objects.delete(key);
    },
    get: async (key) => {
      const entry = objects.get(key);
      return entry === undefined
        ? null
        : {
            bytes: async () => entry.bytes,
            object: entry.object,
            stream: () =>
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(entry.bytes);
                  controller.close();
                },
              }),
          };
    },
    head: async (key) => objects.get(key)?.object ?? null,
    list: async () => ({
      objects: [...objects.values()].map((entry) => entry.object),
      truncated: false,
    }),
    put: async (key, body) => {
      const bytes = new TextEncoder().encode(typeof body === "string" ? body : ""),
        object: StoredObject = {
          contentType: "application/octet-stream",
          etag: "etag",
          key,
          metadata: {},
          size: bytes.length,
        };
      objects.set(key, { bytes, object });
      return object;
    },
  };
}

describe("deferred object store", () => {
  it("binds the store when the env arrives", async () => {
    const deferred = defineDeferredObjectStore(() => fakeObjectStore(), { scope: "process" });
    deferred.bind(undefined);
    deferred.bind({});
    await deferred.store.put("a.txt", "hello");
    await expect(deferred.store.head("a.txt")).resolves.toMatchObject({ size: 5 });
    await expect((await deferred.store.get("a.txt"))?.bytes()).resolves.toEqual(
      new TextEncoder().encode("hello"),
    );
    await expect(deferred.store.list()).resolves.toMatchObject({ truncated: false });
    await deferred.store.delete("a.txt");
    await expect(deferred.store.head("a.txt")).resolves.toBeNull();
  });
});
