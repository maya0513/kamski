import type { Schema } from "@kamski-js/validation";
import type { SocketHandle } from "./endpoints/endpoint-options.ts";

export interface SocketTransport {
  close(code?: number, reason?: string): void;
  onClose(listener: () => void): void;
  onMessage(listener: (text: string) => void): void;
  send(text: string): void;
}

export interface WorkersSocket {
  accept(): void;
  addEventListener(type: "close" | "message", listener: (event: { data?: unknown }) => void): void;
  close(code?: number, reason?: string): void;
  send(text: string): void;
}

export interface WorkersSocketPair {
  client: WorkersSocket;
  server: WorkersSocket;
  transport: SocketTransport;
}

function isWorkersSocket(value: unknown): value is WorkersSocket {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.accept === "function" &&
    typeof record.addEventListener === "function" &&
    typeof record.close === "function" &&
    typeof record.send === "function"
  );
}

export function transportOf(socket: WorkersSocket): SocketTransport {
  return {
    close(code, reason) {
      socket.close(code, reason);
    },
    onClose(listener) {
      socket.addEventListener("close", () => {
        listener();
      });
    },
    onMessage(listener) {
      socket.addEventListener("message", (event) => {
        if (typeof event.data === "string") {
          listener(event.data);
        } else {
          socket.close(1003, "message must be text");
        }
      });
    },
    send(text) {
      socket.send(text);
    },
  };
}

export function workersSocketPair(): WorkersSocketPair | null {
  const Pair = Reflect.get(globalThis, "WebSocketPair") as
    | (new () => Record<string, unknown>)
    | undefined;
  if (typeof Pair !== "function") {
    return null;
  }
  let pair: Record<string, unknown>;
  try {
    pair = new Pair();
  } catch {
    return null;
  }
  const client = pair["0"];
  const server = pair["1"];
  if (!isWorkersSocket(server) || !isWorkersSocket(client)) {
    return null;
  }
  return { client, server, transport: transportOf(server) };
}

export interface WireSocketOptions<Receive, Send> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (socket: SocketHandle<Receive, any>) => unknown;
  onError: (error: unknown) => void;
  receive: Schema<Receive>;
  send: Schema<Send>;
  transport: SocketTransport;
}

export function wireSocket<Receive, Send>(options: WireSocketOptions<Receive, Send>): unknown {
  const { handler, onError, receive, send, transport } = options;
  let closed = false;
  const closeListeners: (() => void)[] = [];
  const fail = (error: unknown): void => {
    if (closed) {
      return;
    }
    closed = true;
    onError(error);
    transport.close(1011, "internal error");
  };
  const handle: SocketHandle<Receive, Send> = {
    close(code, reason) {
      if (closed) {
        return;
      }
      closed = true;
      transport.close(code, reason);
    },
    onClose(listener) {
      closeListeners.push(listener);
    },
    onMessage(listener) {
      transport.onMessage((text) => {
        if (closed) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(text) as unknown;
        } catch {
          closed = true;
          transport.close(1003, "message must be JSON");
          return;
        }
        const result = receive.run(parsed);
        if (!result.ok) {
          closed = true;
          transport.close(1003, "message failed its declared schema");
          return;
        }
        try {
          const returned = listener(result.value) as unknown;
          if (returned instanceof Promise) {
            returned.catch((error: unknown) => {
              fail(error);
            });
          }
        } catch (error) {
          fail(error);
        }
      });
    },
    send(message) {
      if (closed) {
        return;
      }
      const result = send.run(message);
      if (!result.ok) {
        fail(new Error("socket send message failed its declared schema"));
        return;
      }
      transport.send(JSON.stringify(result.value ?? null));
    },
  };
  transport.onClose(() => {
    if (closed) {
      return;
    }
    closed = true;
    for (const listener of closeListeners) {
      listener();
    }
  });
  let result: unknown;
  try {
    result = handler(handle);
  } catch (error) {
    fail(error);
    return undefined;
  }
  if (result instanceof Promise) {
    result.then(
      (value) => {
        if (value !== undefined) {
          fail(
            new TypeError(
              "socket handler response headers arrive with the synchronous return value, not with the handler task",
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
