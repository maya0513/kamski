/**
 * Node アダプタ：fetch 形ハンドラ（dispatch の核）を node:http に
 * 載せる薄い層。環境依存はこのファイルに閉じ込め、核には持ち込まない。
 *
 * Node ↔ fetch の変換（toFetchRequest / sendFetchResponse）は
 * ここが唯一の正本であり、本体 kamski の Node アダプタと dev
 * サーバも "@kamski-js/backend/node" から同じ実装を使う
 * （backend は依存を持たない土台側であり、変換の置き場として
 * 依存の向きに逆らわないため）。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface BackendServer {
  port: number;
  close(): Promise<void>;
}

/** Node のリクエストを fetch 形に変える。GET／HEAD では本文を読まない。 */
export async function toFetchRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      headers.set(name, value.join(", "));
    } else {
      // Node の headers の値は string | string[] | undefined だが、
      // 実在するヘッダの値は undefined にならない。
      headers.set(name, value as string);
    }
  }
  // Node の http サーバが受けたリクエストでは method / url は常に設定される。
  const method = req.method as string;
  if (method === "GET" || method === "HEAD") {
    return new Request(`http://localhost${req.url as string}`, { headers, method });
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new Request(`http://localhost${req.url as string}`, {
    body: Buffer.concat(chunks),
    headers,
    method,
  });
}

/** Fetch 形の応答を Node の応答へ書き写す（本文はストリームのまま流す）。 */
export async function sendFetchResponse(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
): Promise<void> {
  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    res.setHeader(name, value);
  }
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  if (response.body === null) {
    res.end();
    return;
  }
  // 最初のチャンクを読むまではヘッダを送らない。本体が即座に
  // 失敗した場合は、呼び出し側が 500 にできる契約を保つためで
  // ある。最初のチャンクが届いたらヘッダと一緒に書き、以後は
  // ストリームのまま流す（SSE のような長い応答を全読み込み
  // しないため）。
  const reader = response.body.getReader();
  const first = await reader.read();
  if (!first.done) {
    res.write(first.value);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      res.write(value);
    }
  }
  res.end();
}

/** Fetch 形ハンドラを 127.0.0.1 で listen する。port 0 は自動割り当て。 */
export async function listen(
  handler: (request: Request) => Promise<Response>,
  options?: { port?: number },
): Promise<BackendServer> {
  const http: Server = createServer((req, res) => {
    (async (): Promise<void> => {
      const request = await toFetchRequest(req),
        response = await handler(request);
      await sendFetchResponse(req, res, response);
    })().catch((error: unknown) => {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(error instanceof Error ? error.message : String(error));
    });
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 8080, "127.0.0.1", resolvePromise);
  });
  // 起動が成功した時点で address は必ず得られる。
  const address = http.address() as AddressInfo;
  return {
    close: async (): Promise<void> => {
      await new Promise<void>((resolvePromise) => {
        http.close(() => {
          resolvePromise();
        });
        http.closeIdleConnections();
      });
    },
    port: address.port,
  };
}
