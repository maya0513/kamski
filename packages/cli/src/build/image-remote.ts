const MAX_REMOTE_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

export async function fetchRemoteImage(name: string, url: string): Promise<Uint8Array> {
  const { origin } = new URL(url);
  const response = await fetch(url, {
    headers: { accept: "image/avif,image/webp,image/png,image/jpeg" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }).catch((error: unknown) => error);
  if (!(response instanceof Response)) {
    const reason = response instanceof Error ? response.name : "network error";
    throw new Error(
      `remote image "${name}" could not be fetched from ${origin} (${reason}): check the images.remote declaration and the network, then build again`,
      { cause: response },
    );
  }
  if (!response.ok) {
    throw new Error(
      `remote image "${name}" answered HTTP ${response.status} from ${origin}: check the images.remote declaration, then build again`,
    );
  }
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_REMOTE_BYTES) {
    throw new Error(
      `remote image "${name}" declares ${declared} bytes, over the ${MAX_REMOTE_BYTES} byte limit for remote images`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_REMOTE_BYTES) {
    throw new Error(
      `remote image "${name}" is ${bytes.length} bytes, over the ${MAX_REMOTE_BYTES} byte limit for remote images`,
    );
  }
  if (bytes.length === 0) {
    throw new Error(`remote image "${name}" from ${origin} answered an empty body`);
  }
  return bytes;
}

import { createHash } from "node:crypto";
import { join } from "node:path";
import { writeFileWithDirs } from "@kamski-js/core/node";

export async function prepareRemoteSource(args: {
  stagingDir: string;
  file: string;
  url: string;
}): Promise<{ sourcePath: string; sourceBytes: Uint8Array }> {
  const sourceBytes = await fetchRemoteImage(args.file, args.url);
  const hash = createHash("sha256").update(args.url).digest("hex").slice(0, 16);
  const sourcePath = join(
    args.stagingDir,
    ".remote",
    `${hash}-${args.file.split("/").at(-1) ?? args.file}`,
  );
  await writeFileWithDirs(sourcePath, sourceBytes);
  return { sourceBytes, sourcePath };
}
