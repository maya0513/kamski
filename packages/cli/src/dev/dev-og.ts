import { loadOgImageRenderer } from "@kamski-js/frontend/internal/build";
import { ogImagePagePath, ogImageResponse } from "@kamski-js/frontend/internal/dev";
import type { DevContext, DevState } from "./dev-context.ts";

export async function devOgImageResponse(args: {
  ctx: DevContext;
  pathname: string;
  request: Request;
  state: DevState;
}): Promise<Response | null> {
  const { ctx, pathname, request, state } = args;
  if (
    (request.method !== "GET" && request.method !== "HEAD") ||
    ogImagePagePath(pathname) === null
  ) {
    return null;
  }
  const response = await ogImageResponse({
    config: state.config,
    pages: state.pages,
    pathname,
    renderPage: async (match, pagePath, pageRequest) => {
      const rendered = await state.module.renderRuntimeRoute(
        match.pattern,
        pagePath,
        match.params,
        pageRequest,
        state.config,
      );
      return rendered;
    },
    renderer: await loadOgImageRenderer(ctx.root, state.config),
    request,
  });
  return response;
}
