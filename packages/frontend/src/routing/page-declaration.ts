import { isRecord } from "@kamski-js/core/internal";
import type { LoadFunction, LoadProps, LoadResult, PageCacheDeclaration } from "./load.ts";
import type {
  PageMetaDeclaration,
  PageTitle,
  RenderMode,
  RouteModule,
  StaticPathsFunction,
} from "./manifest.ts";
import type { ComponentType } from "preact";

export type PageLoad = (context: never) => LoadResult | Promise<LoadResult>;

export interface PageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
> {
  mode?: RenderMode;
  load?: Load;
  getStaticPaths?: StaticPathsFunction<Ctx, Locale> | ((context: never) => unknown);
  cache?: PageCacheDeclaration;
  streaming?: boolean;
  title?: PageTitle<Load extends LoadFunction<never, never> ? LoadProps<Load> : never>;
  meta?: PageMetaDeclaration<Load extends LoadFunction<never, never> ? LoadProps<Load> : never>;
  data?: Record<string, unknown>;
}

export type PageProps<Page> = Page extends { load?: infer Load }
  ? NonNullable<Load> extends LoadFunction<never, never>
    ? LoadProps<NonNullable<Load>>
    : Record<string, unknown>
  : Record<string, unknown>;

export function definePage<Load extends PageLoad | undefined>(
  declaration: PageDeclaration<unknown, string, Load>,
): PageDeclaration<unknown, string, Load>;
export function definePage<Ctx, Locale extends string = string>(
  declaration: PageDeclaration<Ctx, Locale, LoadFunction<Ctx, Locale> | undefined>,
): PageDeclaration<Ctx, Locale, LoadFunction<Ctx, Locale> | undefined>;
export function definePage(declaration: PageDeclaration): PageDeclaration {
  return declaration;
}

export interface RouteModuleInput<Ctx = unknown> {
  default: ComponentType<never>;
  page?: PageDeclaration<Ctx, string, PageLoad | undefined>;
}

const PAGE_DECLARATION_KEYS = new Set([
  "mode",
  "load",
  "getStaticPaths",
  "cache",
  "streaming",
  "title",
  "meta",
  "data",
]);

function isRouteModule(value: {
  default: ComponentType<never>;
}): value is RouteModule & { default: ComponentType<never> } {
  return typeof value.default === "function";
}

export function routeModule<Ctx = unknown>(input: RouteModuleInput<Ctx>): RouteModule {
  const record: Record<string, unknown> = { ...input };
  for (const key of [...PAGE_DECLARATION_KEYS, "prerender"]) {
    if (record[key] !== undefined) {
      throw new Error(
        `page module exports ${key} beside the component: declare page behavior in one object with export const page = definePage({ ... })`,
      );
    }
  }
  const { page } = input;
  if (page !== undefined) {
    if (!isRecord(page)) {
      throw new TypeError("page declaration must be an object created with definePage({ ... })");
    }
    for (const key of Object.keys(page)) {
      if (!PAGE_DECLARATION_KEYS.has(key)) {
        throw new TypeError(`page declaration has an unknown field "${key}"`);
      }
    }
  }
  const module = { default: input.default, ...page };
  if (!isRouteModule(module)) {
    throw new TypeError("page declaration must be an object created with definePage({ ... })");
  }
  return module;
}
