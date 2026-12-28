import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import {
  loadOgImageRenderer,
  ogImagePath,
  requireOgImageRenderer,
  resolveOgImageOptions,
  type OgImageRenderer,
} from "@kamski-js/frontend/internal/build";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { toPosix } from "./shared.ts";

export interface OgPage {
  meta: unknown;
  path: string;
  title: string;
}

export async function writeOgImage(
  args: {
    config: ResolvedKamskiConfig;
    outDir: string;
    publicFiles: readonly string[];
    renderer?: OgImageRenderer | undefined;
    root: string;
    written: string[];
  },
  page: OgPage,
): Promise<string | undefined> {
  const options = resolveOgImageOptions(page.title, page.meta as never, args.config.site);
  if (options === undefined) {
    return undefined;
  }
  const path = ogImagePath(page.path);
  const file = path.slice(1);
  if (args.publicFiles.includes(file)) {
    throw new Error(
      `public file ${file} is served at ${path}, which is also the generated og image for ${page.path}: rename the public file or remove meta.ogImage`,
    );
  }
  let { renderer } = args;
  if (renderer === undefined && args.config.ogImage?.fonts !== undefined) {
    renderer = await loadOgImageRenderer(args.root, args.config);
  }
  const render = requireOgImageRenderer(renderer, page.path);
  const png = await render(options);
  const target = join(args.outDir, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, png);
  const recorded = toPosix(relative(args.root, target));
  if (!args.written.includes(recorded)) {
    args.written.push(recorded);
  }
  return path;
}
