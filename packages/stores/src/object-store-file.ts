import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isRecord } from "@kamski-js/core/internal";
import {
  assertListOptions,
  assertObjectKey,
  compareObjectKeys,
  preparePut,
  storedBody,
  storedObjectFor,
} from "./object-store.ts";
import type {
  ListObjectsOptions,
  ListObjectsResult,
  ObjectStore,
  StoredBody,
  StoredObject,
} from "@kamski-js/core";

interface StoredMeta {
  contentType: string;
  etag: string;
  metadata: Record<string, string>;
}

export interface FileObjectStoreOptions {
  directory: string;
}

function pathFor(base: string, key: string, suffix: string): string {
  return resolve(join(base, ...key.split("/"))) + suffix;
}

function isStoredMeta(value: unknown): value is StoredMeta {
  return (
    isRecord(value) &&
    typeof value.contentType === "string" &&
    typeof value.etag === "string" &&
    isRecord(value.metadata) &&
    Object.values(value.metadata).every((entry) => typeof entry === "string")
  );
}

export function createFileObjectStore(options: FileObjectStoreOptions): ObjectStore {
  if (typeof options.directory !== "string") {
    throw new TypeError("file object store directory must be a non-empty string");
  }
  if (options.directory.length === 0) {
    throw new Error("file object store directory must be a non-empty string");
  }
  const root = resolve(options.directory),
    objectsDir = join(root, "objects"),
    metaDir = join(root, "meta");
  const readMeta = async (key: string): Promise<StoredMeta | null> => {
    try {
      const parsed: unknown = JSON.parse(await readFile(pathFor(metaDir, key, ".json"), "utf8"));
      return isStoredMeta(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };
  const head = async (key: string): Promise<StoredObject | null> => {
    assertObjectKey(key);
    const meta = await readMeta(key);
    if (meta === null) {
      return null;
    }
    try {
      const info = await stat(pathFor(objectsDir, key, ""));
      return Object.freeze({
        contentType: meta.contentType,
        etag: meta.etag,
        key,
        metadata: Object.freeze({ ...meta.metadata }),
        size: info.size,
      });
    } catch {
      return null;
    }
  };
  const collect = async (dir: string, prefix: string): Promise<string[]> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const groups = await Promise.all(
      entries
        .toSorted((a, b) => compareObjectKeys(a.name, b.name))
        .map(async (entry): Promise<string[]> => {
          const path = join(dir, entry.name);
          let isDirectory = entry.isDirectory();
          if (!isDirectory && entry.isSymbolicLink()) {
            const info = await stat(path);
            isDirectory = info.isDirectory();
          }
          return isDirectory
            ? collect(path, `${prefix}${entry.name}/`)
            : [`${prefix}${entry.name}`];
        }),
    );
    return groups.flat();
  };
  return {
    scope: "host",
    delete: async (key): Promise<void> => {
      assertObjectKey(key);
      await rm(pathFor(objectsDir, key, ""), { force: true });
      await rm(pathFor(metaDir, key, ".json"), { force: true });
    },
    get: async (key): Promise<StoredBody | null> => {
      const object = await head(key);
      if (object === null) {
        return null;
      }
      try {
        return storedBody(object, await readFile(pathFor(objectsDir, key, "")));
      } catch {
        return null;
      }
    },
    head,
    list: async (listOptions: ListObjectsOptions = {}): Promise<ListObjectsResult> => {
      const { cursor, limit, prefix } = assertListOptions(listOptions),
        collected = await collect(objectsDir, ""),
        keys = collected
          .filter((key) => key.startsWith(prefix) && key > cursor)
          .toSorted(compareObjectKeys),
        objects: StoredObject[] = [];
      for (const key of keys) {
        const object = await head(key);
        if (object !== null) {
          objects.push(object);
          if (objects.length > limit) {
            break;
          }
        }
      }
      const truncated = objects.length > limit,
        page = truncated ? objects.slice(0, limit) : objects,
        last = page.at(-1);
      return truncated && last !== undefined
        ? { cursor: last.key, objects: page, truncated }
        : { objects: page, truncated };
    },
    put: async (key, body, putOpts): Promise<StoredObject> => {
      const { bytes, contentType, metadata } = await preparePut(key, body, putOpts),
        object = await storedObjectFor(key, bytes, { contentType, metadata }),
        objectPath = pathFor(objectsDir, key, ""),
        metaPath = pathFor(metaDir, key, ".json");
      await mkdir(dirname(objectPath), { recursive: true });
      await mkdir(dirname(metaPath), { recursive: true });
      await writeFile(objectPath, bytes);
      await writeFile(
        metaPath,
        JSON.stringify({ contentType, etag: object.etag, metadata } satisfies StoredMeta),
      );
      return object;
    },
  };
}
