import type { IslandInstance } from "../render/island.ts";
import type { RenderedPage } from "../render/render.ts";
import type { PageMeta } from "./manifest.ts";
import type { LocaleAlternate } from "../i18n/config.ts";

export interface RuntimeRendered {
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
  locale?: string;
  alternates?: LocaleAlternate[] | undefined;
}

export interface RuntimeStreamResult {
  nonce?: string;
  title: string;
  meta: PageMeta | undefined;
  locale?: string;
  alternates?: LocaleAlternate[] | undefined;
  body: AsyncGenerator<string, IslandInstance[], undefined>;
}

export type RuntimeRenderResult =
  | RuntimeRendered
  | { stream: RuntimeStreamResult }
  | { skipped: true }
  | { redirect: { url: string; status: number } }
  | { notfound: true };
