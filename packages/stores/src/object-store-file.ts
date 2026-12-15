import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isRecord } from "@kamski-js/core/internal";
import {
  assertObjectKey,
  bodyBytes,
  etagOf,
  listPage,
  putOptions,
  storedBody,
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
  if (typeof options.directory !== "string" || options.directory.length === 0) {
    throw new TypeError("file object store directory must be a non-empty string");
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
    const keys: string[] = [];
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return keys;
    }
    for (const name of names.toSorted()) {
      const path = join(dir, name),
        info = await stat(path);
      if (info.isDirectory()) {
        keys.push(...(await collect(path, `${prefix}${name}/`)));
      } else {
        keys.push(`${prefix}${name}`);
      }
    }
    return keys;
  };
  return {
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
      const keys = await collect(objectsDir, ""),
        objects: StoredObject[] = [];
      for (const key of keys) {
        const object = await head(key);
        if (object !== null) {
          objects.push(object);
        }
      }
      return listPage(objects, listOptions);
    },
    put: async (key, body, putOpts): Promise<StoredObject> => {
      assertObjectKey(key);
      const bytes = await bodyBytes(body),
        { contentType, metadata } = putOptions(putOpts),
        object: StoredObject = Object.freeze({
          contentType,
          etag: await etagOf(bytes),
          key,
          metadata: Object.freeze(metadata),
          size: bytes.length,
        }),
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
