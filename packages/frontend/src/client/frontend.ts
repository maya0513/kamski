import { h, type ComponentChildren, type ComponentType } from "preact";
import type { IslandComponent, IslandDefinition } from "../render/island.ts";
import type { HydrateTrigger } from "../render/island-trigger.ts";

export function defineIsland<Props extends object>(
  component: ComponentType<Props>,
  options?: { trigger?: HydrateTrigger },
): IslandComponent<Props> {
  const definition: IslandDefinition<Props> = {
    component,
    trigger: options?.trigger ?? "load",
  };
  return Object.assign((props: Props & { children?: ComponentChildren }) => h(component, props), {
    definition,
  });
}

export { defineConfig, type KamskiConfig, type KamskiConfigInput } from "../config.ts";
export type {
  I18nConfig,
  LocaleAlternate,
  MessageFormatKind,
  MissingContentPolicy,
  MissingTranslationPolicy,
  ResolvedI18nConfig,
} from "../i18n/config.ts";
export type { CspConfig, CspDirectives } from "../routing/csp.ts";
export type { HydrateTrigger, IslandDefinition } from "../render/island.ts";
export {
  Image,
  type DecodedImage,
  type ImageFormat,
  type ImageProps,
  type ImageTransformer,
} from "../render/image.ts";
export {
  feed,
  type FeedContext,
  type FeedDeclaration,
  type FeedDefinition,
  type FeedItem,
} from "../build/feed.ts";
export {
  notFound,
  redirect,
  requireSession,
  type LoadContext,
  type LoadFunction,
  type LoadProps,
  type LoadResult,
  type NotFoundResult,
  type PageCacheDeclaration,
  type PageSession,
  type RedirectResult,
  type SessionGuardResult,
  type SessionReader,
} from "../routing/load.ts";
export {
  AsyncBoundary,
  type AsyncBoundaryProps,
  type AsyncBoundaryTask,
  type AsyncErrorFallback,
} from "../render/stream.ts";
export { Slot, type SlotProps } from "../render/slot.ts";
export {
  type LayoutProps,
  type PageMeta,
  type PageMetaDeclaration,
  type PageTitle,
  type RenderMode,
  type StaticPath,
  type StaticPathsContext,
  type StaticPathsFunction,
} from "../routing/manifest.ts";
export type { Middleware } from "../routing/middleware.ts";
export type {
  DispatchHooks as RuntimeHooks,
  RequestSnapshot,
  ResponseSnapshot,
} from "@kamski-js/backend";
export {
  createMemoryPageCacheStore,
  type CachedPage,
  type PageCacheStore,
  type PageCacheStoreDeclaration,
} from "../routing/page-cache.ts";
export { createD1PageCacheStore } from "../routing/page-cache-d1.ts";
export {
  createKvPageCacheStore,
  type KvNamespaceLike,
  type KvPageCacheStoreOptions,
} from "../routing/page-cache-kv.ts";
