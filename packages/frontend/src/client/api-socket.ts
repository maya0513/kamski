export interface ClientSocket<Send> {
  send(message: Send): void;
  close(): void;
}

export interface SocketHandlers<Receive> {
  onMessage(message: Receive): void;
  onClose?(): void;
  onError?(error: unknown): void;
}

interface BrowserSocket {
  send(text: string): void;
  close(): void;
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
}

export function connectSocket<Send, Receive>(
  url: string,
  handlers: SocketHandlers<Receive>,
  factory?: (url: string) => BrowserSocket,
): ClientSocket<Send> {
  const socketUrl = url.replace(/^http/u, "ws");
  const create = factory ?? ((target: string): BrowserSocket => new WebSocket(target));
  const socket = create(
    socketUrl.startsWith("ws")
      ? socketUrl
      : `${location.origin.replace(/^http/u, "ws")}${socketUrl}`,
  );
  socket.addEventListener("message", (event) => {
    try {
      const parsed: unknown = JSON.parse(String(event.data));
      const deliver: unknown = Reflect.get(handlers, "onMessage");
      if (typeof deliver === "function") {
        Reflect.apply(deliver, handlers, [parsed]);
      }
    } catch (error) {
      handlers.onError?.(error);
    }
  });
  socket.addEventListener("close", () => {
    handlers.onClose?.();
  });
  socket.addEventListener("error", (event) => {
    handlers.onError?.(event);
  });
  return {
    close(): void {
      socket.close();
    },
    send(message): void {
      socket.send(JSON.stringify(message));
    },
  };
}
