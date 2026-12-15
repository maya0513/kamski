import type { Schema } from "@kamski-js/validation";

import { isWithResponse, type SocketTransport } from "@kamski-js/core";

export type { SocketTransport } from "@kamski-js/core";

export interface ServerSocket<Receive, Send> {
  send(message: Send): void;
  onMessage(listener: (message: Receive) => void | Promise<void>): void;
  onClose(listener: () => void): void;
  close(code?: number, reason?: string): void;
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

export function wireSocket(args: {
  transport: SocketTransport;
  receive: Schema<unknown>;
  send: Schema<unknown>;
  onError(error: unknown): void;
  handler(socket: ServerSocket<unknown, unknown>): unknown;
}): unknown {
  const messageListeners: ((message: unknown) => void | Promise<void>)[] = [];
  const closeListeners: (() => void)[] = [];
  let closed = false;
  const socket: ServerSocket<unknown, unknown> = {
    close(code = 1000, reason = ""): void {
      if (!closed) {
        closed = true;
        args.transport.close(code, reason);
      }
    },
    onClose(listener): void {
      closeListeners.push(listener);
    },
    onMessage(listener): void {
      messageListeners.push(listener);
    },
    send(message): void {
      const checked = args.send.run(message);
      if (!checked.ok) {
        fail(new TypeError("socket send message failed its declared schema"));
        return;
      }
      if (!closed) {
        args.transport.send(JSON.stringify(checked.value));
      }
    },
  };
  const fail = (error: unknown): void => {
    args.onError(error);
    socket.close(1011, "internal error");
  };
  args.transport.onMessage((text) => {
    const parsed = parseJson(text);
    if (!parsed.ok) {
      socket.close(1003, "message must be JSON");
      return;
    }
    const checked = args.receive.run(parsed.value);
    if (!checked.ok) {
      socket.close(1003, "message failed its declared schema");
      return;
    }
    for (const listener of messageListeners) {
      try {
        Promise.resolve(listener(checked.value)).catch(fail);
      } catch (error) {
        fail(error);
      }
    }
  });
  args.transport.onClose(() => {
    if (!closed) {
      closed = true;
      for (const listener of closeListeners) {
        listener();
      }
    }
  });
  const result = ((): unknown => {
    try {
      return args.handler(socket);
    } catch (error) {
      fail(error);
      throw error;
    }
  })();
  const task = isWithResponse(result) ? result.value : result;
  if (task instanceof Promise) {
    task.then(
      (resolved) => {
        if (isWithResponse(resolved)) {
          fail(
            new TypeError(
              "socket handler response headers arrive with the synchronous return value: return withResponse(task, { headers }) and let the task carry the connection work",
            ),
          );
        }
      },
      (error: unknown) => {
        fail(error);
      },
    );
  }
  return result;
}

interface WorkersSocket {
  accept(): void;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
}

function isWorkersSocket(value: unknown): value is WorkersSocket {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "accept") === "function" &&
    typeof Reflect.get(value, "send") === "function" &&
    typeof Reflect.get(value, "close") === "function" &&
    typeof Reflect.get(value, "addEventListener") === "function"
  );
}

export function workersSocketPair(): { client: WorkersSocket; transport: SocketTransport } | null {
  const pairValue: unknown = Reflect.get(globalThis, "WebSocketPair");
  if (typeof pairValue !== "function") {
    return null;
  }
  const pair = ((): object | null => {
    try {
      return Reflect.construct(pairValue, []) as object;
    } catch {
      return null;
    }
  })();
  if (pair === null) {
    return null;
  }
  const client: unknown = Reflect.get(pair, "0");
  const server: unknown = Reflect.get(pair, "1");
  if (!isWorkersSocket(client) || !isWorkersSocket(server)) {
    return null;
  }
  server.accept();
  let closed = false;
  return {
    client,
    transport: {
      close(code, reason): void {
        if (!closed) {
          closed = true;
          server.close(code, reason);
        }
      },
      onClose(listener): void {
        server.addEventListener("close", () => {
          listener();
        });
      },
      onMessage(listener): void {
        server.addEventListener("message", (event) => {
          if (typeof event.data === "string") {
            listener(event.data);
          }
        });
      },
      send(text): void {
        server.send(text);
      },
    },
  };
}
