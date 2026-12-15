import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { acceptWebSocket, toFetchRequest } from "@kamski-js/core/node";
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
  const transport = acceptWebSocket(req, socket, head);
  if (transport === null) {
    return;
  }
  const state = "state" in ctx.status ? ctx.status.state : null;
  const request = await toFetchRequest(req);
  let accepted = false;
  if (state?.module.executeSocket !== undefined) {
    accepted = await state.module.executeSocket(request, transport).catch(() => false);
  }
  if (!accepted) {
    transport.close(1008, "rejected");
  }
}
