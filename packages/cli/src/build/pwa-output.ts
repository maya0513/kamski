import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import {
  pwaManifestSource,
  serviceWorkerRegisterSource,
  serviceWorkerSource,
  type KamskiConfig,
} from "@kamski-js/frontend/internal/build";
import { writeTrackedFile } from "@kamski-js/core/node";

const SHELL_EXTENSIONS = new Set([".css", ".html", ".js", ".mjs"]);

function precacheUrlFor(file: string, mode: "shell" | "all"): string | null {
  if (file === "/_headers" || file === "/_redirects") {
    return null;
  }
  if (file.endsWith("/index.html")) {
    return file.slice(0, -"index.html".length);
  }
  if (mode === "all" || SHELL_EXTENSIONS.has(extname(file))) {
    return file;
  }
  return null;
}

function precacheCandidates(outDir: string, url: string): string[] {
  const path = url.slice(1);
  const candidates = url.endsWith("/")
    ? [join(outDir, path, "index.html")]
    : [join(outDir, path), join(outDir, path, "index.html"), join(outDir, `${path}.html`)];
  return candidates.filter((candidate) => {
    const inside = relative(resolve(outDir), resolve(candidate));
    return inside !== "" && inside !== ".." && !inside.startsWith(`..${sep}`);
  });
}

async function precacheContent(args: {
  generated: ReadonlyMap<string, string>;
  outDir: string;
  url: string;
}): Promise<Buffer> {
  const generated = args.generated.get(args.url);
  if (generated !== undefined) {
    return Buffer.from(generated);
  }
  const candidateReads: Promise<Buffer | null>[] = [];
  for (const candidate of precacheCandidates(args.outDir, args.url)) {
    candidateReads.push(readFile(candidate).catch(() => null));
  }
  const candidates = await Promise.all(candidateReads);
  const content = candidates.find((candidate) => candidate !== null);
  if (content !== undefined) {
    return content;
  }
  throw new Error(
    `kamski build: pwa precache target ${args.url} does not exist in the build output: declare a target the build writes, or remove the declaration`,
  );
}

export function pwaReservedPaths(config: KamskiConfig): string[] {
  return config.pwa === undefined
    ? []
    : ["/manifest.webmanifest", "/sw.js", "/kamski-sw-register.js"];
}

export async function writePwaFiles(args: {
  config: KamskiConfig;
  outDir: string;
  publicFiles: readonly string[];
  root: string;
  written: string[];
}): Promise<void> {
  const { config } = args;
  if (config.pwa === undefined) {
    return;
  }
  for (const reserved of pwaReservedPaths(config).map((path) => path.slice(1))) {
    if (args.publicFiles.includes(reserved)) {
      throw new Error(
        `kamski build: public/${reserved} conflicts with the generated PWA file: remove the public file or the pwa declaration`,
      );
    }
  }
  const mode = config.pwa.precache ?? "shell";
  const manifest = pwaManifestSource(config.pwa, config.lang);
  const generated = new Map<string, string>([
    ["/manifest.webmanifest", manifest],
    ["/kamski-sw-register.js", serviceWorkerRegisterSource()],
  ]);
  const precache = new Set<string>(generated.keys());
  for (const file of args.written) {
    if (file.startsWith(`${config.outDir}/`)) {
      const url = precacheUrlFor(`/${file.slice(config.outDir.length + 1)}`, mode);
      if (url !== null) {
        precache.add(url);
      }
    }
  }
  if (mode === "all") {
    for (const icon of config.pwa.icons) {
      precache.add(icon.src);
    }
  }
  if (config.pwa.offline !== undefined) {
    precache.add(config.pwa.offline);
  }
  const targets = [...precache].toSorted();
  const contents = await Promise.all(
    targets.map(async (url): Promise<[string, Buffer]> => [
      url,
      await precacheContent({ generated, outDir: args.outDir, url }),
    ]),
  );
  const iconReads: Promise<Buffer>[] = [];
  for (const icon of config.pwa.icons) {
    iconReads.push(precacheContent({ generated, outDir: args.outDir, url: icon.src }));
  }
  await Promise.all(iconReads);
  const hash = createHash("sha256")
    .update(mode)
    .update(config.pwa.offline ?? "");
  for (const [url, content] of contents) {
    hash.update(url).update(content);
  }
  const cacheName = `kamski-${hash.digest("hex").slice(0, 16)}`;
  const manifestRecorded = await writeTrackedFile({
    content: manifest,
    root: args.root,
    target: join(args.outDir, "manifest.webmanifest"),
  });
  const workerRecorded = await writeTrackedFile({
    content: serviceWorkerSource({
      cacheName,
      offline: config.pwa.offline,
      precache: targets,
    }),
    root: args.root,
    target: join(args.outDir, "sw.js"),
  });
  const registerRecorded = await writeTrackedFile({
    content: serviceWorkerRegisterSource(),
    root: args.root,
    target: join(args.outDir, "kamski-sw-register.js"),
  });
  args.written.push(manifestRecorded, workerRecorded, registerRecorded);
}
