/**
 * 生成エントリ専用の内部面（"@kamski-js/frontend/internal"）。
 *
 * ビルドが生成するサーバエントリと画像マニフェストは、ここから
 * 部品を import する。利用者向けの公開面は index.ts（"."）に
 * 絞ってあり、ここにある部品はアプリのコードから使うための
 * ものではない（予告なく変わりうる）。
 */
export * from "./serializer.ts";
export * from "./island.ts";
export * from "./image.ts";
export * from "./feed.ts";
export * from "./render.ts";
export * from "./stream.ts";
export * from "./config.ts";
export * from "./load.ts";
export * from "./page-cache.ts";
// 観測フックの型は backend が正本（実装も backend の hooks）。
// RuntimeHooks は frontend 側で使ってきた別名として残す。
export type {
  DispatchHooks,
  DispatchHooks as RuntimeHooks,
  RequestSnapshot,
  ResponseSnapshot,
} from "@kamski-js/backend";
export * from "./manifest.ts";
export * from "./slot.ts";
export * from "./markdown.ts";
export type * from "./runtime-api.ts";
export type { RuntimeStreamResult } from "./runtime.ts";
