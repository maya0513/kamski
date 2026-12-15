import { join } from "node:path";
import {
  ogImagePath,
  requireOgImageRenderer,
  resolveOgImageOptions,
  type KamskiConfig,
  type OgImageRenderer,
} from "@kamski-js/frontend/internal/build";
import { writeTrackedFile } from "@kamski-js/core/node";
import type { RenderedRoute } from "./build-helpers.ts";

export async function writeOgImage(
  args: {
    config: KamskiConfig;
    outDir: string;
    publicFiles: readonly string[];
    renderer: OgImageRenderer | undefined;
    root: string;
    written: string[];
  },
  route: RenderedRoute,
): Promise<string | undefined> {
  const options = resolveOgImageOptions(route.title, route.meta, args.config.site);
  if (options === undefined) {
    return undefined;
  }
  const path = ogImagePath(route.path);
  const rel = path
    .slice(1)
    .split("/")
    .map((segment) => decodeURIComponent(segment))
    .join("/");
  if (args.publicFiles.includes(rel)) {
    throw new Error(
      `kamski ogImage: public file ${rel} is served at ${path}, which is also the generated share image for page ${route.path}: rename the public file or declare meta.image on the page`,
    );
  }
  const png = await requireOgImageRenderer(args.renderer, route.path)(options);
  const recorded = await writeTrackedFile({
    content: png,
    root: args.root,
    target: join(args.outDir, rel),
  });
  args.written.push(recorded);
  return path;
}
