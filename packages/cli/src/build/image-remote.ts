import { createHash } from "node:crypto";
import { join } from "node:path";
import { writeFileWithDirs } from "@kamski-js/core/node";

const MAX_REMOTE_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

function assertRemoteUrl(name: string, url: URL): void {
  const loopback =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username !== "" ||
    url.password !== "" ||
    url.hash !== ""
  ) {
    throw new Error(
      `remote image "${name}" must be fetched over https, or http on a loopback host, without credentials or a fragment: check the images.remote declaration, then build again`,
    );
  }
}

async function fetchFollowingRedirects(
  name: string,
  url: string,
  signal: AbortSignal,
): Promise<Response> {
  let current = new URL(url);
  for (let redirects = 0; ; redirects += 1) {
    assertRemoteUrl(name, current);
    const response = await fetch(current, {
      headers: { accept: "image/avif,image/webp,image/png,image/jpeg" },
      redirect: "manual",
      signal,
    });
    if (response.status < 300 || response.status >= 400) {
      return response;
    }
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (location === null || redirects >= MAX_REDIRECTS) {
      throw new Error(
        `remote image "${name}" answered HTTP ${response.status} from ${current.origin} without a usable redirect: check the images.remote declaration, then build again`,
      );
    }
    current = new URL(location, current);
  }
}

async function readCappedBody(name: string, response: Response): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_REMOTE_BYTES) {
    await response.body?.cancel();
    throw new Error(
      `remote image "${name}" declares ${declared} bytes, over the ${MAX_REMOTE_BYTES} byte limit for remote images`,
    );
  }
  if (response.body === null) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.length;
    if (total > MAX_REMOTE_BYTES) {
      await reader.cancel();
      throw new Error(
        `remote image "${name}" is over the ${MAX_REMOTE_BYTES} byte limit for remote images`,
      );
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function fetchRemoteImage(name: string, url: string): Promise<Uint8Array> {
  const { origin } = new URL(url);
  const response = await fetchFollowingRedirects(
    name,
    url,
    AbortSignal.timeout(FETCH_TIMEOUT_MS),
  ).catch((error: unknown) => error);
  if (!(response instanceof Response)) {
    if (response instanceof Error && response.message.startsWith(`remote image "${name}"`)) {
      throw response;
    }
    const reason = response instanceof Error ? response.name : "network error";
    throw new Error(
      `remote image "${name}" could not be fetched from ${origin} (${reason}): check the images.remote declaration and the network, then build again`,
      { cause: response },
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `remote image "${name}" answered HTTP ${response.status} from ${origin}: check the images.remote declaration, then build again`,
    );
  }
  const bytes = await readCappedBody(name, response);
  if (bytes.length === 0) {
    throw new Error(`remote image "${name}" from ${origin} answered an empty body`);
  }
  return bytes;
}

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
    `${hash}-${args.file.split("/").pop() as string}`,
  );
  await writeFileWithDirs(sourcePath, sourceBytes);
  return { sourceBytes, sourcePath };
}
