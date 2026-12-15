import { join } from "node:path";
import { renderOgImageSvg, type KamskiConfig } from "@kamski-js/frontend/internal/build";
import { writeTrackedFile } from "@kamski-js/core/node";
import type { RenderedRoute } from "./build-helpers.ts";

export async function writeOgImage(
  args: { config: KamskiConfig; outDir: string; root: string; written: string[] },
  route: RenderedRoute,
): Promise<string | undefined> {
  const declared = route.meta?.ogImage;
  if (declared === undefined || route.meta?.image !== undefined) {
    return undefined;
  }
  const slug = route.path === "/" ? "index" : route.path.slice(1).replaceAll("/", "-");
  const target = join(args.outDir, "og", `${slug}.svg`);
  const recorded = await writeTrackedFile({
    content: renderOgImageSvg({
      description:
        declared === true
          ? route.meta?.description
          : (declared.description ?? route.meta?.description),
      site: args.config.site,
      title: declared === true ? route.title : (declared.title ?? route.title),
    }),
    root: args.root,
    target,
  });
  args.written.push(recorded);
  return `/og/${slug}.svg`;
}
