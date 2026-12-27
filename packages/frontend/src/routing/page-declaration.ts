import { isRecord } from "@kamski-js/core/internal";
import type {
  ClientLoadFunction,
  ClientLoadProps,
  ClientLoadResult,
  LoadFunction,
  LoadProps,
  LoadResult,
  PageCacheDeclaration,
} from "./load.ts";
import type {
  PageMetaDeclaration,
  PageTitle,
  RouteModule,
  StaticPathsFunction,
} from "./manifest.ts";
import type { ComponentType } from "preact";

export type PageLoad = (context: never) => LoadResult | ClientLoadResult | Promise<unknown>;

export type SitemapDeclaration = boolean | readonly string[];

export interface LoadingProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  params: Params;
  locale: Locale;
  pathname: string;
}

export interface PageErrorProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  error: unknown;
  retry(): void;
  params: Params;
  locale: Locale;
  pathname: string;
}

export interface NotFoundProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  params: Params;
  locale: Locale;
  pathname: string;
}

export interface LayoutDeclaration<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  loading?: ComponentType<LoadingProps<Locale, Params>>;
  error?: ComponentType<PageErrorProps<Locale, Params>>;
  notFound?: ComponentType<NotFoundProps<Locale, Params>>;
}

export function defineLayout<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
>(declaration: LayoutDeclaration<Locale, Params>): LayoutDeclaration<Locale, Params> {
  return declaration;
}

interface PageDeclarationBase<
  Props,
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  title?: PageTitle<Props & { locale: Locale; params: Params; pathname: string }>;
  meta?: PageMetaDeclaration<Props & { locale: Locale; params: Params; pathname: string }>;
  data?: Record<string, unknown>;
  sitemap?: SitemapDeclaration;
}

export interface StaticPageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
  Params extends Record<string, string | string[]> = Record<string, string>,
> extends PageDeclarationBase<
  Load extends LoadFunction<never, never, never> ? LoadProps<Load> : Record<string, unknown>,
  Locale,
  Params
> {
  render?: "static";
  navigation?: "document" | "swap";
  load?: Load;
  getStaticPaths?: StaticPathsFunction<Ctx, Locale> | ((context: never) => unknown);
  cache?: never;
  streaming?: never;
  loading?: never;
  error?: never;
  notFound?: never;
}

export interface ServerPageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
  Params extends Record<string, string | string[]> = Record<string, string>,
> extends PageDeclarationBase<
  Load extends LoadFunction<never, never, never> ? LoadProps<Load> : Record<string, unknown>,
  Locale,
  Params
> {
  render: "server";
  navigation?: "document" | "swap";
  load?: Load;
  getStaticPaths?: never;
  cache?: PageCacheDeclaration;
  streaming?: boolean;
  loading?: never;
  error?: never;
  notFound?: never;
}

export interface ClientPageDeclaration<
  Locale extends string = string,
  Load extends PageLoad | undefined = ClientLoadFunction<Locale> | undefined,
  Params extends Record<string, string | string[]> = Record<string, string>,
> extends PageDeclarationBase<
  Load extends ClientLoadFunction<never, never> ? ClientLoadProps<Load> : Record<string, unknown>,
  Locale,
  Params
> {
  render: "client";
  navigation?: "document" | "spa";
  load?: Load;
  getStaticPaths?: never;
  cache?: never;
  streaming?: never;
  loading?: ComponentType<LoadingProps<Locale, Params>>;
  error?: ComponentType<PageErrorProps<Locale, Params>>;
  notFound?: ComponentType<NotFoundProps<Locale, Params>>;
}

export type PageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
  Params extends Record<string, string | string[]> = Record<string, string>,
> =
  | StaticPageDeclaration<Ctx, Locale, Load, Params>
  | ServerPageDeclaration<Ctx, Locale, Load, Params>
  | ClientPageDeclaration<Locale, Load, Params>;

type LoadContextProps<Load> = Load extends (context: infer Context) => unknown
  ? Context extends { locale: infer Locale; params: infer Params }
    ? { locale: Locale; params: Params; pathname: string }
    : { locale: string; params: Record<string, string>; pathname: string }
  : { locale: string; params: Record<string, string>; pathname: string };

export type PageProps<Page> = Page extends { load?: infer Load }
  ? (NonNullable<Load> extends LoadFunction<never, never, never>
      ? LoadProps<NonNullable<Load>>
      : NonNullable<Load> extends ClientLoadFunction<never, never>
        ? ClientLoadProps<NonNullable<Load>>
        : Record<string, unknown>) &
      LoadContextProps<NonNullable<Load>>
  : { locale: string; params: Record<string, string>; pathname: string };

export function definePage<
  Locale extends string,
  Params extends Record<string, string | string[]>,
  Load extends ClientLoadFunction<Locale, Params>,
>(
  declaration: ClientPageDeclaration<Locale, Load, Params>,
): ClientPageDeclaration<Locale, Load, Params>;
export function definePage<
  Ctx,
  Locale extends string,
  Params extends Record<string, string | string[]>,
  Load extends LoadFunction<Ctx, Locale, Params>,
>(
  declaration:
    | StaticPageDeclaration<Ctx, Locale, Load, Params>
    | ServerPageDeclaration<Ctx, Locale, Load, Params>,
):
  | StaticPageDeclaration<Ctx, Locale, Load, Params>
  | ServerPageDeclaration<Ctx, Locale, Load, Params>;
export function definePage<Load extends PageLoad | undefined>(
  declaration: PageDeclaration<unknown, string, Load>,
): PageDeclaration<unknown, string, Load>;
export function definePage(declaration: PageDeclaration): PageDeclaration {
  return declaration;
}

export interface RouteModuleInput<Ctx = unknown> {
  default: ComponentType<never>;
  page?: {
    render?: string;
    navigation?: string;
    load?: LoadFunction<Ctx> | PageLoad;
    getStaticPaths?: StaticPathsFunction<Ctx> | ((context: never) => unknown);
    cache?: unknown;
    streaming?: unknown;
    loading?: unknown;
    error?: unknown;
    notFound?: unknown;
    title?: unknown;
    meta?: unknown;
    data?: unknown;
    sitemap?: unknown;
  };
}

const PAGE_DECLARATION_KEYS = new Set([
  "render",
  "navigation",
  "load",
  "getStaticPaths",
  "cache",
  "streaming",
  "loading",
  "error",
  "notFound",
  "title",
  "meta",
  "data",
  "sitemap",
]);

function isRouteModule(value: {
  default: ComponentType<never>;
}): value is RouteModule & { default: ComponentType<never> } {
  return typeof value.default === "function";
}

export function routeModule<Ctx = unknown>(input: RouteModuleInput<Ctx>): RouteModule {
  const record: Record<string, unknown> = { ...input };
  for (const key of [...PAGE_DECLARATION_KEYS, "mode", "prerender"]) {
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
        throw new Error(
          key === "mode"
            ? 'page declaration field "mode" is no longer supported: declare render ("static", "server", or "client") and navigation ("document", "swap", or "spa") instead'
            : `page declaration has an unknown field "${key}": known fields are ${[...PAGE_DECLARATION_KEYS].join(", ")}`,
        );
      }
    }
  }
  const module = { default: input.default, ...page };
  if (!isRouteModule(module)) {
    throw new TypeError("page declaration must be an object created with definePage({ ... })");
  }
  return module;
}
