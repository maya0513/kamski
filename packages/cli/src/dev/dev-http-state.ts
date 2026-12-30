import { canonicalPathname } from "@kamski-js/core/internal";
import { createRuntimeApp, createRuntimeHandler, textResponse } from "@kamski-js/frontend/internal";
import { loadOgImageRenderer } from "@kamski-js/frontend/internal/build";
import type { DevContext, DevState } from "./dev-context.ts";
import { loaderSrc } from "./dev-http-helpers.ts";
import { devAssetsResponse, devGeneratedAndPublicResponse } from "./dev-static.ts";

export interface Recorded {
  cookies: string[];
  error: unknown;
  hasError: boolean;
}

export function recordedEntry(state: DevState, recorded: Recorded): typeof state.module {
  const record = <T>(fn: T): T =>
    (async (...args: unknown[]) => {
      try {
        return await (fn as (...a: unknown[]) => unknown)(...args);
      } catch (error) {
        if (!recorded.hasError) {
          recorded.error = error;
        }
        recorded.hasError = true;
        throw error;
      }
    }) as T;
  const targetFor = (pattern: string): typeof state.module => {
    const declaration = state.module.pageDeclarations[pattern];
    return declaration === undefined || declaration.render === "static"
      ? state.buildModule
      : state.module;
  };
  return {
    ...state.module,
    executeBackend: async (): Promise<null> => null,
    hooks: null,
    middleware: null,
    renderRoute: record(async (pattern: string, ...args: unknown[]) =>
      pattern === "/500"
        ? { skipped: true }
        : (targetFor(pattern).renderRoute as (...a: unknown[]) => unknown)(pattern, ...args),
    ) as typeof state.module.renderRoute,
    renderRuntimeRoute: record(async (pattern: string, ...args: unknown[]) =>
      (targetFor(pattern).renderRuntimeRoute as (...a: unknown[]) => unknown)(pattern, ...args),
    ) as typeof state.module.renderRuntimeRoute,
  };
}

export async function canonicalDevRedirect(
  ctx: DevContext,
  state: DevState,
  request: Request,
  pathname: string,
): Promise<Response | null> {
  const canonical = canonicalPathname(pathname);
  if (canonical === pathname) {
    return null;
  }
  const candidates = [canonical];
  const { i18n } = state.config;
  if (i18n !== undefined) {
    const first = canonical.split("/")[1] as string;
    if (i18n.locales.includes(first)) {
      candidates.push(canonical.slice(first.length + 1) || "/");
    }
  }
  const page = candidates.some(
    (candidate) =>
      state.pages?.match(candidate) !== null && state.pages?.match(candidate) !== undefined,
  );
  let generated = false;
  if (!page && (request.method === "GET" || request.method === "HEAD")) {
    const probe = canonical.startsWith("/assets/")
      ? await devAssetsResponse(ctx, canonical, request.method)
      : await devGeneratedAndPublicResponse(ctx, canonical);
    generated = probe !== null && probe.status !== 404;
  }
  if (!page && !generated) {
    return null;
  }
  const search = new URL(request.url).search;
  return new Response(null, {
    headers: { location: `${canonical}${search}` },
    status: 308,
  });
}

export async function produceResponse(
  ctx: DevContext,
  state: DevState,
  request: Request,
  pathname: string,
  recorded: Recorded,
): Promise<Response> {
  const redirect = await canonicalDevRedirect(ctx, state, request, pathname);
  if (redirect !== null) {
    return redirect;
  }
  if (pathname.startsWith("/assets/")) {
    return (
      (await devAssetsResponse(ctx, pathname, request.method)) ?? textResponse(404, "not found")
    );
  }
  if (request.method === "GET" || request.method === "HEAD") {
    const staticResponse = await devGeneratedAndPublicResponse(ctx, pathname);
    if (staticResponse !== null) {
      return staticResponse;
    }
  }
  const entry = recordedEntry(state, recorded);
  const app = createRuntimeApp({
    config: state.config,
    entry,
    feedPaths: [...state.feeds.keys()],
    hasError: state.hasError,
    hasNotfound: state.hasNotfound,
    loaderSrc: loaderSrc(ctx),
    ogImageRenderer: await loadOgImageRenderer(ctx.root, state.config),
    pages:
      state.pagePatterns ??
      (Object.keys(state.module.pageDeclarations).length > 0
        ? Object.keys(state.module.pageDeclarations)
        : state.pages?.match(pathname) !== null && state.pages?.match(pathname) !== undefined
          ? [(state.pages.match(pathname) as { pattern: string }).pattern]
          : []),
    stylesheets: state.stylesheets,
  });
  const matched = state.pages?.match(pathname);
  if (
    matched !== null &&
    matched !== undefined &&
    state.module.pageDeclarations[matched.pattern] === undefined
  ) {
    await entry.renderRoute(matched.pattern, pathname, {}, state.config);
  }
  const handler = createRuntimeHandler(app, async () => null);
  const response = await handler(request);
  if (response.status === 500 && recorded.hasError) {
    recorded.cookies = response.headers.getSetCookie();
    throw recorded.error;
  }
  return response;
}
