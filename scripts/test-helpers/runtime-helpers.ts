import type { renderPage } from "../../packages/frontend/src/render/render.ts";
import type { RuntimeEntry } from "../../packages/frontend/src/routing/runtime.ts";

export interface RenderedPage {
  meta: { description: string } | undefined;
  page: ReturnType<typeof renderPage>;
  title: string;
}

export interface RuntimeHelpers {
  fakeEntry(this: void, overrides?: Partial<RuntimeEntry>): RuntimeEntry;
  noStatic(this: void): Promise<Response | null>;
  rendered(this: void, title: string, html: string, meta?: { description: string }): RenderedPage;
}

export function createRuntimeHelpers(deps: {
  renderMain(html: string): ReturnType<typeof renderPage>;
}): RuntimeHelpers {
  const rendered = (title: string, html: string, meta?: { description: string }): RenderedPage => ({
    meta,
    page: deps.renderMain(html),
    title,
  });
  return {
    fakeEntry: (overrides: Partial<RuntimeEntry> = {}): RuntimeEntry => ({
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
    }),
    noStatic: async (): Promise<Response | null> => {
      await Promise.resolve();
      return null;
    },
    rendered,
  };
}
