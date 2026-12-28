import { listen as coreListen, type BackendServer, type ListenOptions } from "@kamski-js/core/node";

export {
  acceptWebSocket,
  prepareWebSocket,
  sendFetchResponse,
  setClientIp,
  settleWebSocketUpgrade,
  toFetchRequest,
  type BackendServer,
  type ListenOptions,
  type PendingWebSocket,
  type ServerHandle,
  type SocketTransport,
  type SocketUpgradeHeaders,
  type SocketUpgradeResult,
  type ToFetchRequestOptions,
  type UpgradeSocket,
} from "@kamski-js/core/node";

async function guardResponseBody(response: Response): Promise<Response> {
  if (response.body === null) {
    return response;
  }
  const reader = response.body.getReader();
  let first: ReadableStreamReadResult<Uint8Array>;
  try {
    first = await reader.read();
  } catch {
    return new Response("internal error", {
      headers: { "content-type": "text/plain" },
      status: 500,
    });
  }
  if (first.done) {
    return new Response(null, response);
  }
  let pending: Uint8Array | undefined = first.value;
  const stream = new ReadableStream<Uint8Array>({
    async cancel() {
      await reader.cancel();
    },
    async pull(controller) {
      if (pending !== undefined) {
        controller.enqueue(pending);
        pending = undefined;
        return;
      }
      const next = await reader.read();
      if (next.done) {
        controller.close();
        return;
      }
      controller.enqueue(next.value);
    },
  });
  return new Response(stream, response);
}

export async function listen(
  handler: (request: Request) => Promise<Response>,
  options: ListenOptions = {},
): Promise<BackendServer> {
  return coreListen(async (request) => guardResponseBody(await handler(request)), options);
}
