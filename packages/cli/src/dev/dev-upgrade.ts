import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { prepareWebSocket, settleWebSocketUpgrade, toFetchRequest } from "@kamski-js/core/node";
import type { DevContext } from "./dev-context.ts";

export async function handleDevUpgrade(args: {
  ctx: DevContext;
  req: IncomingMessage;
  socket: Duplex;
  head: Buffer;
}): Promise<void> {
  const { ctx, head, req, socket } = args;
  if ((req.headers["sec-websocket-protocol"] ?? "").includes("vite-hmr")) {
    return;
  }
  const pending = prepareWebSocket(req, socket, head);
  if (pending === null) {
    return;
  }
  try {
    const state = "state" in ctx.status ? ctx.status.state : null;
    const request = await toFetchRequest(req);
    const result =
      state?.module.executeSocket === undefined
        ? false
        : await state.module.executeSocket(request, pending.transport);
    await settleWebSocketUpgrade(pending, result);
  } catch {
    await pending.reject(Response.json({ error: "internal_error" }, { status: 500 }));
  }
}
