export interface ApiWebSocket {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  close(): void;
  send(text: string): void;
}

export type ApiWebSocketFactory = (url: string) => ApiWebSocket;

export interface SocketHandlers<Receive> {
  onClose?: (() => void) | undefined;
  onError?: ((error: unknown) => void) | undefined;
  onMessage(message: Receive): void;
}

export interface ApiSocket<Send> {
  close(): void;
  send(message: Send): void;
}

function socketUrl(url: string): string {
  const absolute = /^https?:\/\//u.test(url)
    ? url
    : `${globalThis.location.origin}${url.startsWith("/") ? url : `/${url}`}`;
  return absolute.replace(/^http/u, "ws");
}

export function connectSocket<Receive, Send>(
  url: string,
  handlers: SocketHandlers<Receive>,
  factory?: ApiWebSocketFactory,
): ApiSocket<Send> {
  const create: ApiWebSocketFactory =
      factory ?? ((target: string): ApiWebSocket => new globalThis.WebSocket(target)),
    socket = create(socketUrl(url));
  socket.addEventListener("message", (event) => {
    try {
      Reflect.apply(Reflect.get(handlers, "onMessage"), handlers, [
        JSON.parse(String(event.data)) as unknown,
      ]);
    } catch (error) {
      handlers.onError?.(error);
    }
  });
  socket.addEventListener("error", (event) => {
    handlers.onError?.(event.data ?? event);
  });
  socket.addEventListener("close", () => {
    handlers.onClose?.();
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
