export function markdownShimSource(markdownPath: string): string {
  return [
    `import { localizedMarkdownRoute as localizedImpl, markdownRoute as markdownImpl } from ${JSON.stringify(markdownPath)};`,
    'import type { RouteModule } from "./framework.ts";',
    "export function markdownRoute<Ctx>(source: string, file?: string): RouteModule<Ctx> {",
    "  return markdownImpl(source, file) as unknown as RouteModule<Ctx>;",
    "}",
    "export function localizedMarkdownRoute<Ctx>(sources: readonly { file: string; locale: string; source: string }[], options: { defaultLocale: string; missingContent: string }): RouteModule<Ctx> {",
    "  return localizedImpl(sources, options as never) as unknown as RouteModule<Ctx>;",
    "}",
    "",
  ].join("\n");
}
