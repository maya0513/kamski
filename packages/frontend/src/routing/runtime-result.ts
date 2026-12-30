import type { LocaleAlternate } from "@kamski-js/i18n";
import type { IslandInstance } from "../render/island.ts";
import type { RenderedPage } from "../render/render.ts";
import type { Issue } from "@kamski-js/validation";
import type { NavigationMode } from "./page-declaration.ts";
import type { PageMeta } from "./page-meta.ts";
import type { ClientEnvValues } from "../client/client-env.ts";

export interface RenderedResult {
  alternates?: LocaleAlternate[] | undefined;
  clientEnv?: ClientEnvValues | undefined;
  clientPage?: true | undefined;
  locale?: string | undefined;
  meta: PageMeta | undefined;
  navigation?: NavigationMode | undefined;
  page: RenderedPage;
  pattern?: string | undefined;
  title: string;
}

export interface StreamBody extends AsyncIterable<string> {
  [Symbol.asyncIterator](): AsyncIterator<string, IslandInstance[] | undefined, unknown>;
}

export interface RuntimeStreamResult {
  alternates?: LocaleAlternate[] | undefined;
  clientEnv?: ClientEnvValues | undefined;
  body: StreamBody;
  locale?: string | undefined;
  meta: PageMeta | undefined;
  navigation?: NavigationMode | undefined;
  nonce?: string | undefined;
  title: string;
}

export type RuntimeResult =
  | RenderedResult
  | { invalid: { issues: Issue[] } }
  | { notfound: true }
  | { redirect: { status: number; url: string } }
  | { skipped: true }
  | { stream: RuntimeStreamResult };

export interface RouteRenderer {
  renderRoute(
    pattern: string,
    pathname: string,
    params?: Record<string, string | string[]>,
    config?: unknown,
  ): Promise<RuntimeResult>;
}

export interface RenderedRoute {
  alternates?: LocaleAlternate[] | undefined;
  clientEnv?: ClientEnvValues | undefined;
  locale?: string | undefined;
  meta: PageMeta | undefined;
  navigation?: NavigationMode | undefined;
  page: RenderedPage;
  path: string;
  pattern: string;
  title: string;
}

export type RenderAllItem =
  | RenderedRoute
  | { note?: string | undefined; path: string; skipped: true };
