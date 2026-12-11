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

const VITE_CLIENT_SCRIPT = '<script type="module" src="/@vite/client"></script>';
export const RELOAD_PATH = "/__kamski/reload";
const RELOAD_SCRIPT = `<script>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`;

type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

function devPageOptions(state: DevState, loaderSrc: string): PageResponseOptions {
  return {
    config: state.config,
    loaderSrc,
    transformHtml: (html: string): string =>
      html.replace("</body>", `${VITE_CLIENT_SCRIPT}${RELOAD_SCRIPT}</body>`),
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
