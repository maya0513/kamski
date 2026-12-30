import { createApiEventParseError } from "./api-error.ts";

export interface ApiEventSource {
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
  removeEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
}

export type ApiEventSourceFactory = (
  url: string,
  init?: { withCredentials: boolean },
) => ApiEventSource;

export interface ApiSubscription {
  close(): void;
}

export type ApiEventHandlers = Record<string, ((data: never) => void) | undefined> & {
  onError?: ((error: unknown) => void) | undefined;
  onStreamError?: ((data: never) => void) | undefined;
};

function parseEventData(
  name: string,
  event: MessageEvent<string>,
  onError: ((error: unknown) => void) | undefined,
): { data: unknown } | null {
  try {
    return { data: JSON.parse(event.data) as unknown };
  } catch (error) {
    onError?.(createApiEventParseError(name, event.data, error));
    return null;
  }
}

export function subscribeEvents(
  source: ApiEventSource,
  handlers: Record<string, unknown>,
): ApiSubscription {
  const listeners: [string, (event: MessageEvent<string>) => void][] = [],
    rawOnError = typeof handlers.onError === "function" ? handlers.onError : undefined,
    onError: ((error: unknown) => void) | undefined =
      rawOnError === undefined
        ? undefined
        : (error: unknown): void => {
            Reflect.apply(rawOnError, undefined, [error]);
          },
    onStreamError =
      typeof handlers.onStreamError === "function" ? handlers.onStreamError : undefined;
  const add = (type: string, listener: (event: MessageEvent<string>) => void): void => {
    listeners.push([type, listener]);
    source.addEventListener(type, listener);
  };
  for (const [name, handler] of Object.entries(handlers)) {
    if (name !== "onError" && name !== "onStreamError" && typeof handler === "function") {
      add(name, (event) => {
        const parsed = parseEventData(name, event, onError);
        if (parsed === null) {
          return;
        }
        try {
          Reflect.apply(handler, undefined, [parsed.data]);
        } catch (error) {
          onError?.(error);
        }
      });
    }
  }
  add("error", (event) => {
    if (onStreamError !== undefined && typeof event.data === "string" && event.data !== "") {
      const parsed = parseEventData("error", event, onError);
      if (parsed === null) {
        return;
      }
      try {
        Reflect.apply(onStreamError, undefined, [parsed.data]);
      } catch (error) {
        onError?.(error);
      }
      return;
    }
    onError?.(event);
  });
  return {
    close(): void {
      for (const [type, listener] of listeners) {
        source.removeEventListener(type, listener);
      }
      source.close();
    },
  };
}
