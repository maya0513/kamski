import { assertPageMeta, type PageMeta } from "./page-meta.ts";

export interface PageHeadModule {
  meta?: PageMeta | ((props: Record<string, unknown>) => PageMeta | undefined);
  title?: string | ((props: Record<string, unknown>) => string) | undefined;
}

export function resolvePageTitle(args: {
  fallback: string;
  mod: PageHeadModule;
  pattern: string;
  props: Record<string, unknown>;
}): string {
  const { title } = args.mod;
  if (title === undefined) {
    return args.fallback;
  }
  if (typeof title === "string") {
    return title;
  }
  const resolved: unknown = title(args.props);
  if (typeof resolved !== "string") {
    throw new TypeError(`page ${args.pattern} title function must return a string`);
  }
  return resolved;
}

export function resolvePageMeta(args: {
  mod: PageHeadModule;
  pattern: string;
  props: Record<string, unknown>;
}): PageMeta | undefined {
  const { meta } = args.mod;
  if (meta === undefined) {
    return undefined;
  }
  if (typeof meta !== "function") {
    return meta;
  }
  const resolved = meta(args.props);
  if (resolved === undefined) {
    return undefined;
  }
  return assertPageMeta(resolved, `page ${args.pattern}:`);
}
