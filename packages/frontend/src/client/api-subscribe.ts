import type {
  ApiEventSource,
  ApiEventSourceInit,
  ApiRequestInput,
  SseHandlersOf,
  SseListener,
  SseSubscription,
} from "./api-types.ts";
import { buildUrl, type PreparedRoute } from "./api-url.ts";

interface StreamErrorHandlers {
  onError?(error: unknown): void;
  onStreamError?(data: unknown): void;
}

function registerErrorListeners(
  source: ApiEventSource,
  handlers: StreamErrorHandlers,
  registered: { listener: SseListener; type: string }[],
): void {
  const onSourceError = (event: MessageEvent<string>): void => {
    if (handlers.onStreamError !== undefined && typeof event.data === "string") {
      return;
    }
    handlers.onError?.(event);
  };
  source.addEventListener("error", onSourceError);
  registered.push({ listener: onSourceError, type: "error" });
  if (handlers.onStreamError !== undefined) {
    const listener = (event: MessageEvent<string>): void => {
      if (typeof event.data !== "string") {
        return;
      }
      try {
        const data: unknown = JSON.parse(event.data);
        handlers.onStreamError?.(data);
      } catch (error) {
        handlers.onError?.(error);
      }
    };
    source.addEventListener("error", listener);
    registered.push({ listener, type: "error" });
  }
}

export function subscribeToRoute(args: {
  baseUrl: string;
  handlers: SseHandlersOf<never>;
  input: ApiRequestInput;
  key: string;
  openEventSource(url: string, init?: ApiEventSourceInit): ApiEventSource;
  withCredentials: boolean;
  prepared: PreparedRoute;
}): SseSubscription {
  const { handlers, input: rawInput, key, prepared } = args;
  if (prepared.route.sse !== true) {
    throw new Error(`endpoint ${key} is not a server-sent events endpoint: use request() instead`);
  }
  if (rawInput.headers !== undefined && Object.keys(rawInput.headers).length > 0) {
    throw new Error(
      `endpoint ${key} declares input.headers: EventSource cannot send custom headers, so subscribe() cannot supply them`,
    );
  }
  const source = args.openEventSource(`${args.baseUrl}${buildUrl(prepared, rawInput)}`, {
    withCredentials: args.withCredentials,
  });
  const registered: { listener: SseListener; type: string }[] = [];
  registerErrorListeners(source, handlers, registered);
  for (const [name, handler] of Object.entries(handlers)) {
    if (name !== "onError" && name !== "onStreamError" && typeof handler === "function") {
      const listener = (event: MessageEvent<string>): void => {
        try {
          const data: unknown = JSON.parse(event.data);
          handler(data);
        } catch (error) {
          handlers.onError?.(error);
        }
      };
      source.addEventListener(name, listener);
      registered.push({ listener, type: name });
    }
  }
  return {
    close(): void {
      for (const entry of registered) {
        source.removeEventListener(entry.type, entry.listener);
      }
      source.close();
    },
  };
}
