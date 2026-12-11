import { h } from "preact";
import { renderPage } from "../src/render/render.ts";
import type { RuntimeEntry } from "../src/routing/runtime.ts";

export interface RenderedPage {
  meta: { description: string } | undefined;
  page: ReturnType<typeof renderPage>;
  title: string;
}

export function rendered(
  title: string,
  html: string,
  meta?: { description: string },
): RenderedPage {
  return {
    meta,
    page: renderPage(h("main", null, html)),
    title,
  };
}

export const noStatic = async (): Promise<Response | null> => {
  await Promise.resolve();
  return null;
};

export function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return {
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    middleware: null,
    renderRoute: async () => {
      await Promise.resolve();
      return rendered("not found title", "nf-body");
    },
    renderRuntimeRoute: async () => {
      await Promise.resolve();
      return rendered("live title", "live-body");
    },
    ...overrides,
  };
}
