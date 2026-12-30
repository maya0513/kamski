import type { ComponentChildren, ComponentType } from "preact";
import { isRecord } from "../config-helpers.ts";
import type {
  ClientLoadFunction,
  ClientLoadProps,
  LoadFunction,
  LoadProps,
  LoadResult,
  PageCacheDeclaration,
} from "./load.ts";
import type { PageMeta } from "./page-meta.ts";
import type { RouteParams } from "./route-pattern.ts";

export type RenderMode = "client" | "server" | "static";
export type RenderKind = RenderMode;
export type NavigationMode = "document" | "spa" | "swap";
export type PrefetchMode = "none";
export type NavigationKind = NavigationMode;
export type SitemapDeclaration = boolean | readonly string[];
export type PageTitle<Props> = string | ((props: Props) => string);
export type PageMetaDeclaration<Props> = PageMeta | ((props: Props) => PageMeta | undefined);
export type PageLoad = (context: never) => LoadResult | Promise<unknown>;

export interface StaticPath {
  params: Record<string, string | string[]>;
}

export interface StaticPathsContext<Ctx = unknown, Locale extends string = string> {
  ctx: Ctx;
  locale: Locale;
}

export type StaticPathsFunction<Ctx = unknown, Locale extends string = string> = (
  context: StaticPathsContext<Ctx, Locale>,
) => readonly StaticPath[] | Promise<readonly StaticPath[]>;

export type GetStaticPaths<Ctx = unknown, Locale extends string = string> = StaticPathsFunction<
  Ctx,
  Locale
>;

export interface PageBaseProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = RouteParams,
> {
  locale: Locale;
  params: Params;
  pathname: string;
  request?: Request | undefined;
}

export interface LoadingProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  locale: Locale;
  params: Params;
  pathname: string;
}

export interface PageErrorProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  error: unknown;
  locale: Locale;
  params: Params;
  pathname: string;
  retry(): void;
}

export type ErrorComponentProps = PageErrorProps;

export interface NotFoundProps<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  locale: Locale;
  params: Params;
  pathname: string;
}

export interface LayoutProps<
  Locale extends string = string,
  Data = Record<string, unknown>,
  Params extends Record<string, string | string[]> = RouteParams,
> {
  children?: ComponentChildren | undefined;
  data?: Data | undefined;
  locale: Locale;
  params: Params;
  pathname: string;
  slots: Record<string, ComponentChildren>;
}

export interface LayoutDeclaration<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  error?: ComponentType<PageErrorProps<Locale, Params>> | undefined;
  loading?: ComponentType<LoadingProps<Locale, Params>> | undefined;
  notFound?: ComponentType<NotFoundProps<Locale, Params>> | undefined;
}

interface PageDeclarationBase<
  Props,
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
> {
  data?: Record<string, unknown> | undefined;
  meta?: PageMetaDeclaration<Props & { locale: Locale; params: Params; pathname: string }>;
  sitemap?: SitemapDeclaration | undefined;
  title?: PageTitle<Props & { locale: Locale; params: Params; pathname: string }>;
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
  cache?: never;
  error?: never;
  getStaticPaths?: StaticPathsFunction<Ctx, Locale> | ((context: never) => unknown) | undefined;
  load?: Load;
  loading?: never;
  navigation?: "document" | "swap" | undefined;
  notFound?: never;
  prefetch?: never;
  render?: "static" | undefined;
  streaming?: never;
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
  cache?: PageCacheDeclaration | undefined;
  error?: never;
  getStaticPaths?: never;
  load?: Load;
  loading?: never;
  navigation?: "document" | "swap" | undefined;
  notFound?: never;
  prefetch?: never;
  render: "server";
  streaming?: boolean | undefined;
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
  cache?: never;
  error?: ComponentType<PageErrorProps<Locale, Params>> | undefined;
  getStaticPaths?: never;
  load?: Load;
  loading?: ComponentType<LoadingProps<Locale, Params>> | undefined;
  navigation?: "document" | "spa" | undefined;
  notFound?: ComponentType<NotFoundProps<Locale, Params>> | undefined;
  prefetch?: PrefetchMode | undefined;
  render: "client";
  streaming?: never;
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

export type PageProps<Page = unknown> = Page extends { load?: infer Load }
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

export function defineLayout<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
>(declaration: LayoutDeclaration<Locale, Params>): LayoutDeclaration<Locale, Params> {
  return declaration;
}

export const PAGE_DECLARATION_FIELDS = [
  "render",
  "navigation",
  "prefetch",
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
] as const;

export interface RouteModule {
  cache?: PageCacheDeclaration | undefined;
  data?: Record<string, unknown> | undefined;
  default: ComponentType<never>;
  error?: ComponentType<ErrorComponentProps> | undefined;
  getStaticPaths?:
    | ((...args: never[]) => readonly StaticPath[] | Promise<readonly StaticPath[]>)
    | undefined;
  load?: ((...args: never[]) => unknown) | undefined;
  loading?: ComponentType<Record<string, unknown>> | undefined;
  meta?: PageMeta | ((props: Record<string, unknown>) => PageMeta | undefined);
  navigation?: NavigationMode | undefined;
  notFound?: ComponentType<Record<string, unknown>> | undefined;
  prefetch?: PrefetchMode | undefined;
  render?: RenderMode | undefined;
  sitemap?: boolean | readonly string[] | undefined;
  streaming?: boolean | undefined;
  title?: string | ((props: Record<string, unknown>) => string) | undefined;
}

function isComponentType(value: unknown): value is ComponentType<never> {
  return typeof value === "function";
}

export function routeModule(input: {
  default: ComponentType<never>;
  page?: PageDeclaration | undefined;
}): RouteModule {
  const value: unknown = input;
  if (!isRecord(value)) {
    throw new TypeError("page declaration must be an object");
  }
  const record = value;
  for (const field of [...PAGE_DECLARATION_FIELDS, "mode", "prerender"]) {
    if (Object.hasOwn(record, field)) {
      throw new Error(
        `page module exports ${field} beside the component: declare it with export const page = definePage({ ${field}: ... })`,
      );
    }
  }
  if (!isComponentType(record.default)) {
    throw new TypeError("page declaration must be an object with a default component export");
  }
  const { page } = record;
  if (page === undefined) {
    return { default: record.default };
  }
  if (!isRecord(page)) {
    throw new TypeError("page declaration must be an object");
  }
  const declaration = page;
  if (Object.hasOwn(declaration, "mode")) {
    throw new Error('page declaration field "mode" is no longer supported: declare render instead');
  }
  for (const key of Object.keys(declaration)) {
    if (!(PAGE_DECLARATION_FIELDS as readonly string[]).includes(key)) {
      throw new Error(
        `page declaration has an unknown field "${key}": known fields are ${PAGE_DECLARATION_FIELDS.join(", ")}`,
      );
    }
  }
  const module: RouteModule = { ...declaration, default: record.default };
  return module;
}
