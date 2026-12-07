/**
 * Dev サーバのページ描画の出口（dev-http.ts から分割）。
 *
 * 描画結果（ページ／ストリーム／redirect／notFound）を Node の
 * 応答に変える。ページには Vite の HMR クライアントと再読み込み
 * 用の SSE クライアントを差し込む（dev のみ）。ストリーミングの
 * 結果は、逐次表示より正しさを優先して読み切ってから返す。
 */
import type { ServerResponse } from "node:http";
import type { ServerEntryModule } from "./build.ts";
import { navigationSpread } from "./build-helpers.ts";
import type { DevState } from "./dev.ts";
import { renderDocument } from "./render.ts";
import { collectStreamResult } from "./stream.ts";

const VITE_CLIENT_SCRIPT = '<script type="module" src="/@vite/client"></script>';
export const RELOAD_PATH = "/__kamski/reload";
const RELOAD_SCRIPT = `<script>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`;

function sendPlainNotFound(res: ServerResponse): void {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("not found");
}

type Rendered = Extract<Awaited<ReturnType<ServerEntryModule["renderRoute"]>>, { page: unknown }>;
type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

export function sendPage(args: {
  res: ServerResponse;
  status: number;
  state: DevState;
  rendered: Rendered;
  loaderSrc: string;
}): void {
  const { res, state, rendered } = args,
    html = renderDocument({
      lang: state.config.lang,
      loaderSrc: args.loaderSrc,
      page: rendered.page,
      title: rendered.title,
      ...(rendered.meta === undefined ? {} : { meta: rendered.meta }),
      ...navigationSpread({
        islandCount: rendered.page.islands.length,
        loaderSrc: args.loaderSrc,
        navigation: state.config.clientNavigation === true,
      }),
    });
  res.writeHead(args.status, { "content-type": "text/html; charset=utf-8" });
  res.end(html.replace("</body>", `${VITE_CLIENT_SCRIPT}${RELOAD_SCRIPT}</body>`));
}

export async function sendNotfound(
  state: DevState,
  res: ServerResponse,
  loaderSrc: string,
): Promise<void> {
  if (!state.hasNotfound) {
    sendPlainNotFound(res);
    return;
  }
  const rendered = await state.module.renderRoute("/404", "/404", {}, state.config);
  if (!("page" in rendered)) {
    sendPlainNotFound(res);
    return;
  }
  sendPage({ loaderSrc, res, state, rendered, status: 404 });
}

/**
 * 描画結果を応答に変える。応答を送ったら true、{ skipped: true }
 * （prerender = false のページ）で何も送らなければ false を返す。
 * load の redirect は Location ヘッダで返し、notFound は 404
 * ページに倒す（ランタイムと同じ規則）。
 */
export async function sendRenderOutcome(args: {
  state: DevState;
  res: ServerResponse;
  loaderSrc: string;
  outcome: RenderOutcome;
}): Promise<boolean> {
  const { state, res, loaderSrc } = args;
  let { outcome } = args;
  if ("stream" in outcome) {
    // Dev は逐次表示より正しさを優先し、読み切ってから通常の
    // ページとして返す（差し替えスクリプトは本文に残る）。
    outcome = await collectStreamResult(outcome.stream);
  }
  if ("page" in outcome) {
    sendPage({ loaderSrc, rendered: outcome, res, state, status: 200 });
    return true;
  }
  if ("redirect" in outcome) {
    res.writeHead(outcome.redirect.status, { location: outcome.redirect.url });
    res.end();
    return true;
  }
  if ("notfound" in outcome) {
    await sendNotfound(state, res, loaderSrc);
    return true;
  }
  return false;
}
