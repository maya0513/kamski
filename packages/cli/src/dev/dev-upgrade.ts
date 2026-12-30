import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { prepareWebSocket, settleWebSocketUpgrade } from "@kamski-js/core/node";
import type { DevContext } from "./dev-context.ts";
import { attachClientIp } from "./dev-http-helpers.ts";

function reject(socket: Duplex, status: number, body: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${status === 404 ? "Not Found" : "Internal Server Error"}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
  );
  socket.end();
}

export async function handleDevUpgrade(args: {
  ctx: DevContext;
  head: Buffer;
  req: IncomingMessage;
  socket: Duplex;
}): Promise<void> {
  const protocol = args.req.headers["sec-websocket-protocol"];
  if (
    typeof protocol === "string" &&
    protocol
      .split(",")
      .map((part) => part.trim())
      .includes("vite-hmr")
  ) {
    return;
  }
  if (!("state" in args.ctx.status)) {
    reject(args.socket, 500, "dev server is not built");
    return;
  }
  const { executeSocket } = args.ctx.status.state.module;
  if (executeSocket === undefined) {
    reject(args.socket, 404, "not found");
    return;
  }
  const pending = prepareWebSocket(args.req, args.socket, args.head);
  if (pending === null) {
    return;
  }
  const host = args.req.headers.host ?? "localhost";
  const request = new Request(`http://${host}${args.req.url ?? "/"}`, {
    headers: Object.entries(args.req.headers).flatMap(([name, value]) =>
      value === undefined
        ? []
        : [[name, Array.isArray(value) ? value.join(", ") : value] as [string, string]],
    ),
    method: args.req.method ?? "GET",
  });
  attachClientIp(args.req, request, args.ctx.config.trustedClientIpHeader);
  try {
    await settleWebSocketUpgrade(pending, await executeSocket(request, pending.transport));
  } catch {
    args.socket.destroy();
  }
}
