import { statSync } from "node:fs";
import { join } from "node:path";

export const SERVER_CONTENT_WARN_BYTES = 512 * 1024;
export const SERVER_BUNDLE_WARN_BYTES = 1024 * 1024;

export interface CollectionSize {
  bytes: number;
  entries: number;
  name: string;
  runtime: string;
}

export function contentSizeNotes(collections: readonly CollectionSize[]): string[] {
  const server = collections.filter((collection) => collection.runtime === "server");
  const total = server.reduce((sum, collection) => sum + collection.bytes, 0);
  if (total <= SERVER_CONTENT_WARN_BYTES) {
    return [];
  }
  const largest = server.toSorted((a, b) => b.bytes - a.bytes)[0] as CollectionSize;
  return [
    `kamski size: collections declared runtime: "server" embed ${total} bytes of content in the server bundle, over the ${SERVER_CONTENT_WARN_BYTES}-byte warning threshold (largest: "${largest.name}" at ${largest.bytes} bytes across ${largest.entries} entries): declare runtime: "build" for collections only static pages, feeds, the sitemap or OG images read, so their entries stay out of the server bundle`,
  ];
}

function bundleNote(label: string, bytes: number | null): string[] {
  if (bytes === null || bytes <= SERVER_BUNDLE_WARN_BYTES) {
    return [];
  }
  return [
    `kamski size: the ${label} bundle is ${bytes} bytes, over the ${SERVER_BUNDLE_WARN_BYTES}-byte warning threshold: kamski analyze reports the client, server and content sizes`,
  ];
}

export function serverBundleSizeNotes(args: {
  serverBytes: number | null;
  workersBytes: number | null;
}): string[] {
  return [
    ...bundleNote("server", args.serverBytes),
    ...bundleNote("workers server", args.workersBytes),
  ];
}

function sizeOrNull(path: string): number | null {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
}

export function serverBundleSizeNotesForWorkDir(workDir: string, workers: boolean): string[] {
  const serverDir = join(workDir, "internal", "server");
  return serverBundleSizeNotes({
    serverBytes: sizeOrNull(join(serverDir, "entry-server.js")),
    workersBytes: workers ? sizeOrNull(join(serverDir, "entry-server.workers.js")) : null,
  });
}
