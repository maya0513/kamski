import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

export const SERVER_CONTENT_WARN_BYTES = 512 * 1024;
export const SERVER_BUNDLE_WARN_BYTES = 1024 * 1024;

export interface CollectionSize {
  bytes: number;
  entries: number;
  name: string;
  runtime: "build" | "server";
}

export function contentSizeNotes(sizes: readonly CollectionSize[]): string[] {
  const server = sizes.filter((size) => size.runtime === "server");
  let serverBytes = 0;
  let [largest] = server;
  for (const size of server) {
    serverBytes += size.bytes;
    if (largest === undefined || size.bytes > largest.bytes) {
      largest = size;
    }
  }
  if (serverBytes <= SERVER_CONTENT_WARN_BYTES || largest === undefined) {
    return [];
  }
  return [
    `kamski size: collections declared runtime: "server" embed ${serverBytes} bytes of content in the server bundle, over the ${SERVER_CONTENT_WARN_BYTES}-byte warning threshold (largest: "${largest.name}" at ${largest.bytes} bytes across ${largest.entries} entries): declare runtime: "build" for collections only static pages, feeds, the sitemap or OG images read, so their entries stay out of the server bundle`,
  ];
}

export function serverBundleSizeNotes(args: {
  serverBytes: number | null;
  workersBytes: number | null;
}): string[] {
  const notes: string[] = [];
  if (args.serverBytes !== null && args.serverBytes > SERVER_BUNDLE_WARN_BYTES) {
    notes.push(
      `kamski size: the server bundle is ${args.serverBytes} bytes, over the ${SERVER_BUNDLE_WARN_BYTES}-byte warning threshold: collections declared runtime: "build" stay out of it, and kamski analyze reports the client, server and content sizes`,
    );
  }
  if (args.workersBytes !== null && args.workersBytes > SERVER_BUNDLE_WARN_BYTES) {
    notes.push(
      `kamski size: the workers server bundle is ${args.workersBytes} bytes, over the ${SERVER_BUNDLE_WARN_BYTES}-byte warning threshold: collections declared runtime: "build" stay out of it, and kamski analyze reports the client, server and content sizes`,
    );
  }
  return notes;
}

export function serverBundleSizeNotesForWorkDir(workDir: string, workersBundle: boolean): string[] {
  const serverFile = join(workDir, "internal", "server", "entry-server.js"),
    workersFile = join(workDir, "internal", "server", "entry-server.workers.js");
  return serverBundleSizeNotes({
    serverBytes: existsSync(serverFile) ? statSync(serverFile).size : null,
    workersBytes: workersBundle && existsSync(workersFile) ? statSync(workersFile).size : null,
  });
}
