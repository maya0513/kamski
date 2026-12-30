import type { InputOf, Schema } from "@kamski-js/validation";
import type { ComponentChildren, ComponentType } from "preact";
import type {
  ClientLoadContext,
  ClientLoadFunction,
  ClientLoadProps,
  ClientLoadResult,
  LoadContext,
  LoadFunction,
  LoadProps,
  LoadResult,
  PageCacheDeclaration,
} from "./load.ts";
import type { PageMeta } from "./page-meta.ts";
import type { PrefetchDeclaration } from "./prefetch.ts";
import type { RouteParams } from "./route-pattern.ts";

export type RenderMode = "client" | "server" | "static";
export type RenderKind = RenderMode;
export type NavigationMode = "document" | "spa" | "swap";
export type { PrefetchDeclaration } from "./prefetch.ts";
export type NavigationKind = NavigationMode;
export type SitemapDeclaration = boolean | readonly string[];
export type PageTitle<Props> = string | ((props: Props) => string);
export type PageMetaDeclaration<Props> = PageMeta | ((props: Props) => PageMeta | undefined);
export type PageLoad = (context: never) => LoadResult | Promise<unknown>;

export type AnyPageInputSchema = Schema<Record<string, unknown>, Record<string, unknown>>;

export type PageSchemaOutput<Declared> = [Declared] extends [undefined]
  ? Record<never, never>
  : [NonNullable<Declared>] extends [Schema<infer Output>]
    ? Output
    : Record<never, never>;

export type PageSchemaInput<Declared> = [Declared] extends [undefined]
  ? Record<never, never>
  : [NonNullable<Declared>] extends [Schema<unknown>]
    ? InputOf<NonNullable<Declared>>
    : Record<never, never>;

export interface StaticPath<ParamsInput = Record<string, string | string[]>> {
  params: ParamsInput;
}

export interface StaticPathsContext<Ctx = unknown, Locale extends string = string> {
  ctx: Ctx;
  locale: Locale;
}

export type StaticPathsFunction<
  Ctx = unknown,
  Locale extends string = string,
  ParamsInput = Record<string, string | string[]>,
> = (
  context: StaticPathsContext<Ctx, Locale>,
) => readonly StaticPath<ParamsInput>[] | Promise<readonly StaticPath<ParamsInput>[]>;

export type GetStaticPaths<
  Ctx = unknown,
  Locale extends string = string,
  ParamsInput = Record<string, string | string[]>,
> = StaticPathsFunction<Ctx, Locale, ParamsInput>;

export interface PageBaseProps<
  Locale extends string = string,
  Params = RouteParams,
  SearchParams = Record<never, never>,
> {
  locale: Locale;
  params: Params;
  pathname: string;
  request?: Request | undefined;
  searchParams: SearchParams;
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
  Params = RouteParams,
  SearchParams = Record<string, unknown>,
> {
  children?: ComponentChildren | undefined;
  data?: Data | undefined;
  locale: Locale;
  params: Params;
  pathname: string;
  searchParams?: SearchParams | undefined;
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

type DeclarationProps<Props, Locale, ParamsSchema, SearchSchema> = Props & {
  locale: Locale;
  params: PageSchemaOutput<ParamsSchema>;
  pathname: string;
  searchParams: PageSchemaOutput<SearchSchema>;
};

interface PageDeclarationBase<
  Props,
  Locale extends string = string,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
> {
  data?: Record<string, unknown> | undefined;
  meta?: PageMetaDeclaration<DeclarationProps<Props, Locale, ParamsSchema, SearchSchema>>;
  params?: ParamsSchema;
  searchParams?: SearchSchema;
  sitemap?: SitemapDeclaration | undefined;
  title?: PageTitle<DeclarationProps<Props, Locale, ParamsSchema, SearchSchema>>;
}

export interface StaticPageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
> extends PageDeclarationBase<
  Load extends LoadFunction<never, never, never, never> ? LoadProps<Load> : Record<string, unknown>,
  Locale,
  ParamsSchema
> {
  cache?: never;
  error?: never;
  getStaticPaths?:
    | StaticPathsFunction<Ctx, Locale, PageSchemaInput<ParamsSchema>>
    | ((context: never) => unknown)
    | undefined;
  load?: Load;
  loading?: never;
  navigation?: "document" | "swap" | undefined;
  notFound?: never;
  prefetch?: PrefetchDeclaration | undefined;
  render?: "static" | undefined;
  searchParams?: never;
  streaming?: never;
}

export interface ServerPageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
> extends PageDeclarationBase<
  Load extends LoadFunction<never, never, never, never> ? LoadProps<Load> : Record<string, unknown>,
  Locale,
  ParamsSchema,
  SearchSchema
> {
  cache?: PageCacheDeclaration | undefined;
  error?: never;
  getStaticPaths?: never;
  load?: Load;
  loading?: never;
  navigation?: "document" | "swap" | undefined;
  notFound?: never;
  prefetch?: PrefetchDeclaration | undefined;
  render: "server";
  streaming?: boolean | undefined;
}

export interface ClientPageDeclaration<
  Locale extends string = string,
  Load extends PageLoad | undefined = ClientLoadFunction<Locale> | undefined,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
> extends PageDeclarationBase<
  Load extends ClientLoadFunction<never, never, never>
    ? ClientLoadProps<Load>
    : Record<string, unknown>,
  Locale,
  ParamsSchema,
  SearchSchema
> {
  cache?: never;
  error?: ComponentType<PageErrorProps<Locale>> | undefined;
  getStaticPaths?: never;
  load?: Load;
  loading?: ComponentType<LoadingProps<Locale>> | undefined;
  navigation?: "document" | "spa" | undefined;
  notFound?: ComponentType<NotFoundProps<Locale>> | undefined;
  prefetch?: PrefetchDeclaration | undefined;
  render: "client";
  streaming?: never;
}

export type PageDeclaration<
  Ctx = unknown,
  Locale extends string = string,
  Load extends PageLoad | undefined = LoadFunction<Ctx, Locale> | undefined,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
> =
  | StaticPageDeclaration<Ctx, Locale, Load, ParamsSchema>
  | ServerPageDeclaration<Ctx, Locale, Load, ParamsSchema, SearchSchema>
  | ClientPageDeclaration<Locale, Load, ParamsSchema, SearchSchema>;

type LoadLocale<Load> = Load extends (context: infer Context) => unknown
  ? Context extends { locale: infer Locale }
    ? Locale
    : string
  : string;

type DeclaredField<Page, Key extends string> = Key extends keyof Page ? Page[Key] : undefined;

export type PageProps<Page = unknown> = (Page extends { load?: infer Load }
  ? NonNullable<Load> extends LoadFunction<never, never, never, never>
    ? LoadProps<NonNullable<Load>>
    : NonNullable<Load> extends ClientLoadFunction<never, never, never>
      ? ClientLoadProps<NonNullable<Load>>
      : Record<string, unknown>
  : Record<string, unknown>) & {
  locale: Page extends { load?: infer Load } ? LoadLocale<NonNullable<Load>> : string;
  params: PageSchemaOutput<DeclaredField<Page, "params">>;
  pathname: string;
  searchParams: PageSchemaOutput<DeclaredField<Page, "searchParams">>;
};

export function definePage<
  Load extends (
    context: ClientLoadContext<
      never,
      PageSchemaOutput<ParamsSchema>,
      PageSchemaOutput<SearchSchema>
    >,
  ) => ClientLoadResult | Promise<ClientLoadResult>,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
>(
  declaration: ClientPageDeclaration<string, Load, ParamsSchema, SearchSchema>,
): ClientPageDeclaration<string, Load, ParamsSchema, SearchSchema>;
export function definePage<
  Load extends (
    context: LoadContext<
      never,
      never,
      PageSchemaOutput<ParamsSchema>,
      PageSchemaOutput<SearchSchema>
    >,
  ) => LoadResult | Promise<LoadResult>,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
>(
  declaration: ServerPageDeclaration<unknown, string, Load, ParamsSchema, SearchSchema>,
): ServerPageDeclaration<unknown, string, Load, ParamsSchema, SearchSchema>;
export function definePage<
  Load extends (
    context: LoadContext<never, never, PageSchemaOutput<ParamsSchema>>,
  ) => LoadResult | Promise<LoadResult>,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
>(
  declaration: StaticPageDeclaration<unknown, string, Load, ParamsSchema>,
): StaticPageDeclaration<unknown, string, Load, ParamsSchema>;
export function definePage<
  Locale extends string = string,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
>(
  declaration: ClientPageDeclaration<Locale, undefined, ParamsSchema, SearchSchema>,
): ClientPageDeclaration<Locale, undefined, ParamsSchema, SearchSchema>;
export function definePage<
  Locale extends string = string,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
  SearchSchema extends AnyPageInputSchema | undefined = undefined,
>(
  declaration: ServerPageDeclaration<unknown, Locale, undefined, ParamsSchema, SearchSchema>,
): ServerPageDeclaration<unknown, Locale, undefined, ParamsSchema, SearchSchema>;
export function definePage<
  Locale extends string = string,
  ParamsSchema extends AnyPageInputSchema | undefined = undefined,
>(
  declaration: StaticPageDeclaration<unknown, Locale, undefined, ParamsSchema>,
): StaticPageDeclaration<unknown, Locale, undefined, ParamsSchema>;
export function definePage(declaration: PageDeclaration): PageDeclaration {
  return declaration;
}

export function defineLayout<
  Locale extends string = string,
  Params extends Record<string, string | string[]> = Record<string, string>,
>(declaration: LayoutDeclaration<Locale, Params>): LayoutDeclaration<Locale, Params> {
  return declaration;
}

export { PAGE_DECLARATION_FIELDS, routeModule, type RouteModule } from "./route-module.ts";
