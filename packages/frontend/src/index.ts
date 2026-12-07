/**
 * 利用者向けの公開面（"@kamski-js/frontend"）。
 *
 * アプリのコード（routes / islands / feeds / kamski.config.ts /
 * kamski.server.ts）が import するのはここまで。生成エントリが
 * 使う内部部品は "@kamski-js/frontend/internal" に分けてある。
 */
export { defineConfig, type KamskiConfig } from "./config.ts";
export { defineIsland, type HydrateTrigger, type IslandDefinition } from "./render/island.ts";
export {
  Image,
  type DecodedImage,
  type ImageFormat,
  type ImageProps,
  type ImageTransformer,
} from "./render/image.ts";
export {
  feed,
  type FeedContext,
  type FeedDeclaration,
  type FeedDefinition,
  type FeedItem,
} from "./build/feed.ts";
export {
  notFound,
  redirect,
  type LoadContext,
  type LoadFunction,
  type LoadProps,
  type LoadResult,
  type NotFoundResult,
  type PageCacheDeclaration,
  type RedirectResult,
} from "./routing/load.ts";
export {
  AsyncBoundary,
  type AsyncBoundaryProps,
  type AsyncBoundaryTask,
  type AsyncErrorFallback,
} from "./render/stream.ts";
export { Slot, type SlotProps } from "./render/slot.ts";
export { type LayoutProps, type PageMeta, type StaticPath } from "./routing/manifest.ts";
export type { Middleware } from "./routing/runtime-api.ts";
// 観測フックの型は backend が正本（実装も backend の hooks）。
// RuntimeHooks は frontend 側で使ってきた別名として残す。
export type {
  DispatchHooks,
  DispatchHooks as RuntimeHooks,
  RequestSnapshot,
  ResponseSnapshot,
} from "@kamski-js/backend";
