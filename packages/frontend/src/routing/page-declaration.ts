import type { ComponentChildren, ComponentType } from "preact";
import { isRecord } from "../config-helpers.ts";
import type { LoadProps, PageCacheDeclaration } from "./load.ts";
import type { PageMeta } from "./page-meta.ts";
import type { RouteParams } from "./route-pattern.ts";

export type RenderMode = "client" | "server" | "static";
export type NavigationMode = "document" | "spa" | "swap";

export interface StaticPath {
  params: Record<string, string | string[]>;
}

export interface StaticPathsContext<Ctx = unknown, Locale extends string = string> {
  ctx: Ctx;
  locale: Locale;
}

export type GetStaticPaths<Ctx = unknown> = (
  context: StaticPathsContext<Ctx>,
) => readonly StaticPath[] | Promise<readonly StaticPath[]>;

export interface PageBaseProps {
  locale: string;
  params: RouteParams;
  pathname: string;
  request?: Request | undefined;
}

export type PageProps<Declaration = unknown> = Declaration extends { load?: unknown }
  ? LoadProps<NonNullable<Declaration["load"]>> & PageBaseProps
  : PageBaseProps;

export interface ErrorComponentProps {
  error: unknown;
  retry(): void;
}

export interface LayoutProps<Data = Record<string, unknown>> {
  children?: ComponentChildren | undefined;
  data?: Data | undefined;
  locale: string;
  params: RouteParams;
  pathname: string;
  slots: Record<string, ComponentChildren>;
}

export interface PageDeclaration<Props = Record<string, unknown>, Ctx = unknown> {
  readonly __ctx?: Ctx | undefined;
  cache?: PageCacheDeclaration | undefined;
  data?: Record<string, unknown> | undefined;
  error?: ComponentType<ErrorComponentProps> | undefined;
  getStaticPaths?:
    | ((...args: never[]) => readonly StaticPath[] | Promise<readonly StaticPath[]>)
    | undefined;
  load?: ((...args: never[]) => unknown) | undefined;
  loading?: ComponentType<Record<string, unknown>> | undefined;
  meta?: PageMeta | ((props: Props) => PageMeta | undefined);
  navigation?: NavigationMode | undefined;
  notFound?: ComponentType<Record<string, unknown>> | undefined;
  render?: RenderMode | undefined;
  sitemap?: boolean | readonly string[] | undefined;
  streaming?: boolean | undefined;
  title?: string | ((props: Props) => string) | undefined;
}

export interface LayoutDeclaration {
  error?: ComponentType<ErrorComponentProps> | undefined;
  loading?: ComponentType<Record<string, unknown>> | undefined;
  notFound?: ComponentType<Record<string, unknown>> | undefined;
}

export function definePage<Declaration extends PageDeclaration>(
  declaration: Declaration,
): Omit<Declaration, "load"> & { load?: Declaration["load"] | undefined } {
  return declaration;
}

export function defineLayout(declaration: LayoutDeclaration): LayoutDeclaration {
  return declaration;
}

export const PAGE_DECLARATION_FIELDS = [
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
