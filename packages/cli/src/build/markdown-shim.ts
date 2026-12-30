export function markdownShimSource(markdownPath: string): string {
  return [
    `import { localizedMarkdownRoute as localizedImpl, markdownRoute as markdownImpl } from ${JSON.stringify(markdownPath)};`,
    'import type { RouteModule } from "./framework.ts";',
    "export function markdownRoute<Ctx>(source: string, file?: string, directives?: unknown): RouteModule<Ctx> {",
    "  return markdownImpl(source, file, directives as never) as unknown as RouteModule<Ctx>;",
    "}",
    "export function localizedMarkdownRoute<Ctx>(sources: readonly { file: string; locale: string; source: string }[], options: { defaultLocale: string; missingContent: string }, directives?: unknown): RouteModule<Ctx> {",
    "  return localizedImpl(sources, options as never, directives as never) as unknown as RouteModule<Ctx>;",
    "}",
    "",
  ].join("\n");
}
