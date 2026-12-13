import {
  applyMiddleware as applyMiddlewareShared,
  errorFallbackText,
  errorResponse as errorResponseShared,
  notFoundResponse as notFoundResponseShared,
  outcomeToResponse as outcomeToResponseShared,
  type PageResponseOptions,
} from "@kamski-js/frontend/internal/dev";
import type { ServerEntryModule } from "@kamski-js/frontend/internal/build";

import type { DevState } from "./dev-context.ts";

export const RELOAD_PATH = "/__kamski/reload";

function devScripts(nonce: string | undefined): string {
  const attr = nonce === undefined ? "" : ` nonce="${nonce}"`;
  return (
    `<script type="module" src="/@vite/client"${attr}></script>` +
    `<script${attr}>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`
  );
}

type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

function devPageOptions(
  state: DevState,
  loaderSrc: string,
  pathname?: string,
): PageResponseOptions {
  return {
    config: state.config,
    pathname,
    dev: true,
    loaderSrc,
    transformHtml: (html: string, nonce: string | undefined): string =>
      html.replace("</body>", `${devScripts(nonce)}</body>`),
  };
}

export async function notFoundResponse(
  state: DevState,
  loaderSrc: string,
  pathname?: string,
): Promise<Response> {
  const response = await notFoundResponseShared({
    ...devPageOptions(state, loaderSrc, pathname),
    hasNotfound: state.hasNotfound,
    renderer: state.module,
  });
  return response;
}

export async function applyMiddleware(
  state: DevState,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  if (state.module.middleware === null) {
    return run();
  }
  const response = await applyMiddlewareShared(state.module.middleware, request, run);
  return response;
}

export async function outcomeToResponse(args: {
  state: DevState;
  loaderSrc: string;
  outcome: RenderOutcome;
  pathname?: string;
}): Promise<Response | null> {
  const response = await outcomeToResponseShared({
    ...devPageOptions(args.state, args.loaderSrc, args.pathname),
    hasNotfound: args.state.hasNotfound,
    outcome: args.outcome,
    renderer: args.state.module,
  });
  return response;
}

export async function errorResponse(args: {
  state: DevState;
  loaderSrc: string;
  error: unknown;
  pathname?: string;
}): Promise<Response> {
  const response = await errorResponseShared({
    ...devPageOptions(args.state, args.loaderSrc, args.pathname),
    fallbackText: errorFallbackText(args.error),
    hasError: args.state.hasError,
    renderer: args.state.module,
  });
  return response;
}
