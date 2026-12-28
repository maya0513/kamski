import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import {
  pwaManifestSource,
  serviceWorkerRegisterSource,
  serviceWorkerSource,
} from "@kamski-js/frontend/internal/build";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { toPosix } from "./shared.ts";

export function pwaReservedPaths(config: ResolvedKamskiConfig): string[] {
  return config.pwa === undefined
    ? []
    : ["/manifest.webmanifest", "/sw.js", "/kamski-sw-register.js"];
}

function precachePaths(args: {
  config: ResolvedKamskiConfig;
  outDir: string;
  written: readonly string[];
}): string[] {
  const paths = new Set<string>();
  const precacheAll = args.config.pwa?.precache === "all";
  for (const recorded of args.written) {
    const normalized = toPosix(recorded);
    const segments = normalized.split("/");
    const distIndex = segments.lastIndexOf("dist");
    const file = distIndex === -1 ? normalized : segments.slice(distIndex + 1).join("/");
    if (file === "" || file === "_headers" || file === "_redirects") {
      continue;
    }
    if (!precacheAll) {
      const shell =
        file.endsWith(".html") ||
        file.startsWith("assets/") ||
        file === "manifest.webmanifest" ||
        file === "kamski-sw-register.js";
      if (!shell) {
        continue;
      }
    }
    paths.add(`/${file}`);
    if (file === "index.html") {
      paths.add("/");
    }
    if (file.endsWith("/index.html")) {
      const dir = file.slice(0, -"/index.html".length);
      paths.add(`/${dir}`);
      paths.add(`/${dir}/`);
    }
  }
  paths.add("/manifest.webmanifest");
  paths.add("/kamski-sw-register.js");
  if (args.config.pwa?.offline !== undefined) {
    paths.add(args.config.pwa.offline);
    paths.add(`${args.config.pwa.offline}/`);
  }
  return [...paths].toSorted();
}

export async function writePwaFiles(args: {
  config: ResolvedKamskiConfig;
  outDir: string;
  publicFiles: readonly string[];
  root: string;
  written: string[];
}): Promise<void> {
  if (args.config.pwa === undefined) {
    return;
  }
  for (const file of ["manifest.webmanifest", "sw.js", "kamski-sw-register.js"]) {
    if (args.publicFiles.includes(file)) {
      throw new Error(
        `public file ${file} conflicts with the generated PWA file /${file}: rename the public file or remove the pwa declaration`,
      );
    }
  }
  const precache = precachePaths(args);
  for (const target of [
    ...args.config.pwa.icons.map((icon) => icon.src),
    ...(args.config.pwa.offline === undefined ? [] : [args.config.pwa.offline]),
  ]) {
    const clean = target.replace(/^\//u, "");
    const candidates = [
      join(args.outDir, clean),
      join(args.outDir, clean, "index.html"),
      join(args.outDir, `${clean}.html`),
    ];
    if (clean.includes("..") || !candidates.some((candidate) => existsSync(candidate))) {
      throw new Error(`pwa precache target ${target} does not exist in the build output`);
    }
  }
  const hash = createHash("sha256");
  for (const path of precache) {
    hash.update(path);
    hash.update("\0");
    const file = path === "/" ? "index.html" : path.slice(1);
    const candidates = [
      join(args.outDir, file),
      join(args.outDir, file, "index.html"),
      join(args.outDir, `${file}.html`),
    ];
    for (const candidate of candidates) {
      try {
        hash.update(await readFile(candidate));
      } catch {}
    }
    hash.update("\0");
  }
  const cacheName = `kamski-${hash.digest("hex").slice(0, 16)}`;
  const files: [string, string][] = [
    ["manifest.webmanifest", pwaManifestSource(args.config.pwa, args.config.lang)],
    [
      "sw.js",
      serviceWorkerSource({
        cacheName,
        offline: args.config.pwa.offline,
        precache,
      }),
    ],
    ["kamski-sw-register.js", serviceWorkerRegisterSource()],
  ];
  for (const [file, content] of files) {
    const target = join(args.outDir, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
    const recorded = toPosix(relative(args.root, target));
    if (!args.written.includes(recorded)) {
      args.written.push(recorded);
    }
  }
}
