import { assertPageMeta, type PageMeta, type RouteModule } from "./manifest.ts";

export function resolvePageTitle(args: {
  pattern: string;
  mod: Pick<RouteModule, "title">;
  props: Record<string, unknown>;
  fallback: string;
}): string {
  const { fallback, mod, pattern, props } = args;
  if (mod.title === undefined) {
    return fallback;
  }
  if (typeof mod.title === "string") {
    return mod.title;
  }
  const title: unknown = mod.title(props);
  if (typeof title !== "string") {
    throw new TypeError(`page ${pattern} title function must return a string`);
  }
  return title;
}

export function resolvePageMeta(args: {
  pattern: string;
  mod: Pick<RouteModule, "meta">;
  props: Record<string, unknown>;
}): PageMeta | undefined {
  const { mod, pattern, props } = args;
  if (mod.meta === undefined) {
    return undefined;
  }
  if (typeof mod.meta !== "function") {
    return mod.meta;
  }
  const meta: unknown = mod.meta(props);
  if (meta === undefined) {
    return undefined;
  }
  return assertPageMeta(meta, `page ${pattern}:`);
}
