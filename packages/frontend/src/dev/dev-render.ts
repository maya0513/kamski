import type { ServerEntryModule } from "../build/server-entry-module.ts";
import {
  applyMiddleware as applyMiddlewareShared,
  errorFallbackText,
  errorResponse as errorResponseShared,
  notFoundResponse as notFoundResponseShared,
  outcomeToResponse as outcomeToResponseShared,
  type PageResponseOptions,
} from "../routing/page-response.ts";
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

function devPageOptions(state: DevState, loaderSrc: string): PageResponseOptions {
  return {
    config: state.config,
    dev: true,
    loaderSrc,
    transformHtml: (html: string, nonce: string | undefined): string =>
      html.replace("</body>", `${devScripts(nonce)}</body>`),
  };
}

export async function notFoundResponse(state: DevState, loaderSrc: string): Promise<Response> {
  const response = await notFoundResponseShared({
    ...devPageOptions(state, loaderSrc),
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
}): Promise<Response | null> {
  const response = await outcomeToResponseShared({
    ...devPageOptions(args.state, args.loaderSrc),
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
}): Promise<Response> {
  const response = await errorResponseShared({
    ...devPageOptions(args.state, args.loaderSrc),
    fallbackText: errorFallbackText(args.error),
    hasError: args.state.hasError,
    renderer: args.state.module,
  });
  return response;
}
