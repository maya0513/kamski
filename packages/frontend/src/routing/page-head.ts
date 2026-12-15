import type { PageMeta, RouteModule } from "./manifest.ts";
import { resolveMetaValue, resolveTitleValue } from "./page-meta.ts";

export function resolvePageTitle(args: {
  pattern: string;
  mod: Pick<RouteModule, "title">;
  props: Record<string, unknown>;
  fallback: string;
}): string {
  return resolveTitleValue(args.mod.title, args.props, args.pattern, args.fallback);
}

export function resolvePageMeta(args: {
  pattern: string;
  mod: Pick<RouteModule, "meta">;
  props: Record<string, unknown>;
}): PageMeta | undefined {
  return resolveMetaValue(args.mod.meta, args.props, args.pattern, false);
}
