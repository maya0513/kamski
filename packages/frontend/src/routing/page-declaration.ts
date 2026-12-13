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

export interface LoadingProps<Locale extends string = string> {
  params: Record<string, string>;
  locale: Locale;
  pathname: string;
}

export interface PageErrorProps<Locale extends string = string> {
  error: unknown;
  retry(): void;
  params: Record<string, string>;
  locale: Locale;
  pathname: string;
}

interface PageDeclarationBase<Props, Locale extends string = string> {
  title?: PageTitle<Props & { locale: Locale; pathname: string }>;
  meta?: PageMetaDeclaration<Props & { locale: Locale; pathname: string }>;
  data?: Record<string, unknown>;
}

export interface StaticPageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
> extends PageDeclarationBase<
  Load extends LoadFunction<never, never> ? LoadProps<Load> : Record<string, unknown>,
  Locale
> {
  render?: "static";
  navigation?: "document" | "client";
  load?: Load;
  getStaticPaths?: StaticPathsFunction<Ctx, Locale> | ((context: never) => unknown);
  cache?: never;
  streaming?: never;
  loading?: never;
  error?: never;
}

export interface ServerPageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
> extends PageDeclarationBase<
  Load extends LoadFunction<never, never> ? LoadProps<Load> : Record<string, unknown>,
  Locale
> {
  render: "server";
  navigation?: "document" | "client";
  load?: Load;
  getStaticPaths?: never;
  cache?: PageCacheDeclaration;
  streaming?: boolean;
  loading?: never;
  error?: never;
}

export interface ClientPageDeclaration<
  Locale extends string = string,
  Load extends PageLoad | undefined = ClientLoadFunction<Locale> | undefined,
> extends PageDeclarationBase<
  Load extends ClientLoadFunction<never> ? ClientLoadProps<Load> : Record<string, unknown>,
  Locale
> {
  render: "client";
  navigation?: "document" | "spa";
  load?: Load;
  getStaticPaths?: never;
  cache?: never;
  streaming?: never;
  loading?: ComponentType<LoadingProps<Locale>>;
  error?: ComponentType<PageErrorProps<Locale>>;
}

export type PageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
> =
  | StaticPageDeclaration<Ctx, Locale, Load>
  | ServerPageDeclaration<Ctx, Locale, Load>
  | ClientPageDeclaration<Locale, Load>;

export type PageProps<Page> = Page extends { load?: infer Load }
  ? NonNullable<Load> extends LoadFunction<never, never>
    ? LoadProps<NonNullable<Load>>
    : NonNullable<Load> extends ClientLoadFunction<never>
      ? ClientLoadProps<NonNullable<Load>>
      : Record<string, unknown>
  : Record<string, unknown>;

export function definePage<Locale extends string, Load extends ClientLoadFunction<Locale>>(
  declaration: ClientPageDeclaration<Locale, Load>,
): ClientPageDeclaration<Locale, Load>;
export function definePage<Ctx, Locale extends string, Load extends LoadFunction<Ctx, Locale>>(
  declaration: StaticPageDeclaration<Ctx, Locale, Load> | ServerPageDeclaration<Ctx, Locale, Load>,
): StaticPageDeclaration<Ctx, Locale, Load> | ServerPageDeclaration<Ctx, Locale, Load>;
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
    title?: unknown;
    meta?: unknown;
    data?: unknown;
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
        throw new TypeError(
          key === "mode"
            ? 'page declaration field "mode" is no longer supported: declare render ("static", "server", or "client") and navigation ("document", "client", or "spa") instead'
            : `page declaration has an unknown field "${key}"`,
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
