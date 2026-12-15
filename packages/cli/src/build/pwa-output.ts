import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  pwaManifestSource,
  serviceWorkerRegisterSource,
  serviceWorkerSource,
  type KamskiConfig,
} from "@kamski-js/frontend/internal/build";
import { writeTrackedFile } from "@kamski-js/core/node";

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
  for (const reserved of ["manifest.webmanifest", "sw.js", "kamski-sw-register.js"]) {
    if (args.publicFiles.includes(reserved)) {
      throw new Error(
        `kamski build: public/${reserved} conflicts with the generated PWA file: remove the public file or the pwa declaration`,
      );
    }
  }
  const precache = new Set<string>(["/manifest.webmanifest"]);
  for (const file of args.written) {
    if (file.startsWith(`${config.outDir}/`)) {
      const path = `/${file.slice(config.outDir.length + 1)}`;
      if (path.endsWith("/index.html")) {
        precache.add(path.slice(0, -"index.html".length));
      } else if (!path.endsWith(".html") && path !== "/_headers" && path !== "/_redirects") {
        precache.add(path);
      }
    }
  }
  for (const icon of config.pwa.icons) {
    precache.add(icon.src);
  }
  if (config.pwa.offline !== undefined) {
    precache.add(config.pwa.offline);
  }
  const manifest = pwaManifestSource(config.pwa, config.lang);
  const cacheName = `kamski-${createHash("sha256")
    .update(manifest)
    .update([...precache].toSorted().join("\n"))
    .digest("hex")
    .slice(0, 16)}`;
  const manifestRecorded = await writeTrackedFile({
    content: manifest,
    root: args.root,
    target: join(args.outDir, "manifest.webmanifest"),
  });
  const workerRecorded = await writeTrackedFile({
    content: serviceWorkerSource({
      cacheName,
      offline: config.pwa.offline,
      precache: [...precache],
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
