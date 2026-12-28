import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type { ListObjectsResult, ObjectStore, StoredBody, StoredObject } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import {
  assertListOptions,
  assertObjectKey,
  etagOf,
  objectBodyBytes,
  paginateObjects,
  resolvePutOptions,
  storedBodyOf,
} from "./object-store.ts";

export function createFileObjectStore(options: { directory: string }): ObjectStore {
  const directory: unknown = (options as { directory?: unknown } | undefined)?.directory;
  if (typeof directory !== "string") {
    throw new TypeError("file object store directory must be a non-empty string");
  }
  if (directory.length === 0) {
    throw new Error("file object store directory must be a non-empty string");
  }
  const objectPath = (key: string): string => join(directory, "objects", ...key.split("/")),
    metaPath = (key: string): string => `${join(directory, "meta", ...key.split("/"))}.json`,
    head = async (key: string): Promise<StoredObject | null> => {
      const validKey = assertObjectKey(key);
      let meta: unknown;
      try {
        meta = JSON.parse(await readFile(metaPath(validKey), "utf8"));
      } catch {
        return null;
      }
      if (
        !isRecord(meta) ||
        typeof meta.contentType !== "string" ||
        typeof meta.etag !== "string" ||
        !isRecord(meta.metadata)
      ) {
        return null;
      }
      const metadata: Record<string, string> = {};
      for (const [name, value] of Object.entries(meta.metadata)) {
        if (typeof value !== "string") {
          return null;
        }
        metadata[name] = value;
      }
      try {
        const info = await stat(objectPath(validKey));
        if (!info.isFile()) {
          return null;
        }
        return {
          contentType: meta.contentType,
          etag: meta.etag,
          key: validKey,
          lastModified: info.mtime.toISOString(),
          metadata,
          size: info.size,
        };
      } catch {
        return null;
      }
    },
    walk = async (current: string): Promise<string[]> => {
      let entries;
      try {
        entries = await readdir(current, { withFileTypes: true });
      } catch {
        return [];
      }
      const keys: string[] = [];
      for (const entry of entries) {
        const path = join(current, entry.name),
          info = entry.isSymbolicLink() ? await stat(path) : undefined;
        if (entry.isDirectory() || info?.isDirectory() === true) {
          keys.push(...(await walk(path)));
        } else {
          keys.push(relative(join(directory, "objects"), path).split(sep).join("/"));
        }
      }
      return keys;
    };
  return {
    delete: async (key): Promise<void> => {
      const validKey = assertObjectKey(key);
      await rm(objectPath(validKey), { force: true });
      await rm(metaPath(validKey), { force: true });
    },
    get: async (key): Promise<StoredBody | null> => {
      const object = await head(key);
      if (object === null) {
        return null;
      }
      return storedBodyOf(object, await readFile(objectPath(object.key)));
    },
    head,
    list: async (listOptions): Promise<ListObjectsResult> => {
      const resolved = assertListOptions(listOptions),
        keys = await walk(join(directory, "objects")),
        objects: StoredObject[] = [];
      for (const key of keys) {
        const object = await head(key);
        if (object !== null) {
          objects.push(object);
        }
      }
      return paginateObjects(objects, resolved);
    },
    put: async (key, body, putOptions): Promise<StoredObject> => {
      const validKey = assertObjectKey(key),
        resolved = resolvePutOptions(putOptions),
        bytes = await objectBodyBytes(body),
        object: StoredObject = {
          contentType: resolved.contentType,
          etag: await etagOf(bytes),
          key: validKey,
          metadata: resolved.metadata,
          size: bytes.length,
        };
      await mkdir(dirname(objectPath(validKey)), { recursive: true });
      await mkdir(dirname(metaPath(validKey)), { recursive: true });
      await writeFile(objectPath(validKey), bytes);
      await writeFile(
        metaPath(validKey),
        JSON.stringify({
          contentType: object.contentType,
          etag: object.etag,
          metadata: object.metadata,
        }),
      );
      const info = await stat(objectPath(validKey));
      return {
        ...object,
        lastModified: info.mtime.toISOString(),
        metadata: { ...object.metadata },
      };
    },
    scope: "host",
  };
}
