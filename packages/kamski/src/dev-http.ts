/**
 * Dev サーバのリクエスト処理（dev.ts が起動と再ビルドを持つ）。
 *
 * 配信するもの：ページ（リクエスト時に描画。動的ルートは URL の
 * params で描く）、api（GET をその場で実行し、契約と報告は静的
 * ビルドと同一）、public/ のファイル、.kamski 配下にビルドした
 * クライアント資産。ビルドに失敗している間はページと api への
 * リクエストにエラーを返し、最後に成功した状態では配信しない。
 * ページには再読み込み用の SSE クライアントを差し込む（dev のみ）。
 */
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { ServerEntryModule } from "./build.ts";
import type { DevContext, DevState } from "./dev.ts";
import { renderDocument } from "./render.ts";

const RELOAD_PATH = "/__kamski/reload";
const RELOAD_SCRIPT = `<script>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`;

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(body);
}

async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

async function serveFile(res: ServerResponse, dir: string, rel: string): Promise<boolean> {
  // 引数 rel は URL の pathname 由来であり、正規化で `..` セグメントは到達しない。
  // 絶対パスでも join は dir の下に保つため、dir の外は読まれない。
  const target = join(dir, rel);
  const body = await readFileOrNull(target);
  if (body === null) {
    return false;
  }
  res.writeHead(200, {
    "content-type": MIME_TYPES[extname(target)] ?? "application/octet-stream",
  });
  res.end(body);
  return true;
}

type Rendered = Extract<Awaited<ReturnType<ServerEntryModule["renderRoute"]>>, { page: unknown }>;

function sendPage(args: {
  res: ServerResponse;
  status: number;
  state: DevState;
  rendered: Rendered;
}): void {
  const { res, state, rendered } = args,
    html = renderDocument({
      lang: state.config.lang,
      loaderSrc: "/assets/client.js",
      page: rendered.page,
      title: rendered.title,
      ...(rendered.meta === undefined ? {} : { meta: rendered.meta }),
    });
  res.writeHead(args.status, { "content-type": "text/html; charset=utf-8" });
  res.end(html.replace("</body>", `${RELOAD_SCRIPT}</body>`));
}

async function sendNotfound(state: DevState, res: ServerResponse): Promise<void> {
  if (!state.hasNotfound) {
    sendText(res, 404, "not found");
    return;
  }
  const rendered = await state.module.renderRoute("/404", "/404", {}, state.config);
  if ("skipped" in rendered) {
    sendText(res, 404, "not found");
    return;
  }
  sendPage({ res, state, rendered, status: 404 });
}

async function handleApi(args: {
  state: DevState;
  pattern: string;
  params: Record<string, string>;
  pathname: string;
  req: IncomingMessage;
  res: ServerResponse;
}): Promise<void> {
  const { state, pathname, req, res } = args;
  if (req.method !== "GET") {
    sendText(res, 404, "not found");
    return;
  }
  const execution = await state.module.buildApiEndpointAt(args.pattern, {
    params: args.params,
    path: pathname,
  });
  if (execution.skipped) {
    console.log(`skipped (prerender = false): ${args.pattern}`);
    sendText(res, 404, "not found");
    return;
  }
  for (const note of execution.notes) {
    console.log(note);
  }
  const [endpoint] = execution.endpoints;
  if (endpoint === undefined) {
    sendText(res, 404, "not found");
    return;
  }
  res.writeHead(200, endpoint.contentType === null ? {} : { "content-type": endpoint.contentType });
  res.end(endpoint.body);
}

async function handleRequest(
  ctx: DevContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  // サーバのリクエストでは url は常に設定される（型だけが undefined を許す）。
  const url = new URL(req.url as string, "http://localhost");
  let { pathname } = url;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }
  if (pathname === RELOAD_PATH) {
    if (req.method !== "GET") {
      sendText(res, 404, "not found");
      return;
    }
    res.writeHead(200, { "cache-control": "no-cache", "content-type": "text/event-stream" });
    res.write(": connected\n\n");
    ctx.clients.add(res);
    req.on("close", () => {
      ctx.clients.delete(res);
    });
    return;
  }
  if (pathname.startsWith("/assets/")) {
    if (!(await serveFile(res, ctx.assetsDir, pathname.slice("/assets/".length)))) {
      sendText(res, 404, "not found");
    }
    return;
  }
  if (await serveFile(res, join(ctx.root, ctx.config.publicDir), pathname.slice(1))) {
    return;
  }
  if ("error" in ctx.status) {
    sendText(res, 500, `kamski dev: build failed: ${ctx.status.error}`);
    return;
  }
  const { state } = ctx.status;
  const apiMatch = state.apis.match(pathname);
  if (apiMatch !== null) {
    await handleApi({
      params: apiMatch.params,
      pathname,
      pattern: apiMatch.pattern,
      req,
      res,
      state,
    });
    return;
  }
  const pageMatch = state.pages.match(pathname);
  if (pageMatch !== null) {
    const rendered = await state.module.renderRoute(
      pageMatch.pattern,
      pathname,
      pageMatch.params,
      state.config,
    );
    if ("skipped" in rendered) {
      console.log(`skipped (prerender = false): ${pageMatch.pattern}`);
      await sendNotfound(state, res);
      return;
    }
    sendPage({ res, state, rendered, status: 200 });
    return;
  }
  await sendNotfound(state, res);
}

export function createRequestHandler(ctx: DevContext) {
  // リクエスト処理のエラーはここで一括して 500 にする。
  return (req: IncomingMessage, res: ServerResponse): void => {
    handleRequest(ctx, req, res).catch((error: unknown) => {
      // 応答ヘッダ送信後の処理はメモリ上のデータだけで同期的に throw しないため、
      // ここに来る時点でヘッダは常に未送信である。
      sendText(res, 500, error instanceof Error ? error.message : String(error));
    });
  };
}
