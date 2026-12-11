import type { ServerEntryModule } from "../build/build.ts";
import {
  applyMiddleware as applyMiddlewareShared,
  documentResponse,
  notFoundResponse as notFoundResponseShared,
  outcomeToResponse as outcomeToResponseShared,
  type PageResponseOptions,
} from "../routing/page-response.ts";
import type { DevState } from "./dev-context.ts";

const VITE_CLIENT_SCRIPT = '<script type="module" src="/@vite/client"></script>';
export const RELOAD_PATH = "/__kamski/reload";
const RELOAD_SCRIPT = `<script>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`;

type Rendered = Extract<Awaited<ReturnType<ServerEntryModule["renderRoute"]>>, { page: unknown }>;
type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

function devPageOptions(state: DevState, loaderSrc: string): PageResponseOptions {
  return {
    config: state.config,
    loaderSrc,
    transformHtml: (html: string): string =>
      html.replace("</body>", `${VITE_CLIENT_SCRIPT}${RELOAD_SCRIPT}</body>`),
  };
}

export function pageResponse(args: {
  status: number;
  state: DevState;
  rendered: Rendered;
  loaderSrc: string;
}): Response {
  return documentResponse({
    ...devPageOptions(args.state, args.loaderSrc),
    rendered: args.rendered,
    status: args.status,
  });
}

export async function notFoundResponse(state: DevState, loaderSrc: string): Promise<Response> {
  const response = await notFoundResponseShared({
    ...devPageOptions(state, loaderSrc),
    hasNotfound: state.hasNotfound,
    render404: async () => {
      const rendered = await state.module.renderRoute("/404", "/404", {}, state.config);
      return rendered;
    },
  });
  return response;
}

export async function applyMiddleware(
  state: DevState,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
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
    render404: async () => {
      const rendered = await args.state.module.renderRoute("/404", "/404", {}, args.state.config);
      return rendered;
    },
  });
  return response;
}
