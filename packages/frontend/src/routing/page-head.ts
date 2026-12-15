import type { PageMeta, RouteModule } from "./manifest.ts";
import { resolveMetaValue, resolveTitleValue } from "./page-meta.ts";

export function resolvePageTitle(args: {
  pattern: string;
  mod: Pick<RouteModule, "title">;
  props: Record<string, unknown>;
  fallback: string;
}): string {
  return resolveTitleValue({
    fallback: args.fallback,
    pattern: args.pattern,
    props: args.props,
    title: args.mod.title,
  });
}

export function resolvePageMeta(args: {
  pattern: string;
  mod: Pick<RouteModule, "meta">;
  props: Record<string, unknown>;
}): PageMeta | undefined {
  return resolveMetaValue({
    meta: args.mod.meta,
    pattern: args.pattern,
    props: args.props,
    validateDeclaredObject: false,
  });
}
