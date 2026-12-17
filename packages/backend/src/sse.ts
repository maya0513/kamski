import type { Issue, Schema } from "@kamski-js/validation";
import { issueFor } from "@kamski-js/validation/internal";
import type { SseErrorData } from "@kamski-js/core";

export interface SseEvent {
  data: string;
  event?: string;
  id?: string;
  retry?: number;
}

export type SseEventValidationError = Error & {
  readonly event: string | null;
  readonly issues: Issue[];
  readonly kind: "sse-event-validation";
  readonly name: "SseEventValidationError";
};

export function createSseEventValidationError(
  event: string | null,
  issues: Issue[],
): SseEventValidationError {
  const message =
    event === null
      ? `an sse event failed validation and was dropped: ${issues.map((issue) => issue.message).join("; ")}`
      : `sse event "${event}" failed validation and was dropped: ${issues.map((issue) => issue.message).join("; ")}`;
  return Object.assign(new Error(message), {
    event,
    issues,
    kind: "sse-event-validation" as const,
    name: "SseEventValidationError" as const,
  });
}

export function isSseEventValidationError(error: unknown): error is SseEventValidationError {
  if (!(error instanceof Error) || !("kind" in error) || !("issues" in error)) {
    return false;
  }
  return error.kind === "sse-event-validation" && Array.isArray(error.issues);
}

const LINE_BREAK = /[\r\n]/u;

const UNSAFE_FIELD = /[\r\n\0]/u;

function assertSseField(name: "event" | "id", value: string | undefined): void {
  if (value !== undefined && typeof value !== "string") {
    throw new TypeError(`sse ${name} must not contain CR, LF, or NUL`);
  }
  if (value !== undefined && UNSAFE_FIELD.test(value)) {
    throw new Error(`sse ${name} must not contain CR, LF, or NUL`);
  }
}

function assertSseRetry(retry: number | undefined): void {
  if (retry !== undefined && typeof retry !== "number") {
    throw new TypeError("sse retry must be a non-negative integer");
  }
  if (retry !== undefined && (!Number.isInteger(retry) || retry < 0)) {
    throw new Error("sse retry must be a non-negative integer");
  }
}

function ssePrefix(
  event: string | undefined,
  id: string | undefined,
  retry: number | undefined,
): string {
  let out = "";
  if (event !== undefined) {
    out += `event: ${event}\n`;
  }
  if (id !== undefined) {
    out += `id: ${id}\n`;
  }
  if (retry !== undefined) {
    out += `retry: ${retry}\n`;
  }
  return out;
}

export function formatSseEvent(event: SseEvent): string {
  assertSseField("event", event.event);
  assertSseField("id", event.id);
  assertSseRetry(event.retry);
  const prefix = ssePrefix(event.event, event.id, event.retry);
  if (!LINE_BREAK.test(event.data)) {
    return `${prefix}data: ${event.data}\n\n`;
  }
  const lines: string[] = [];
  for (const line of event.data.split(/\r\n|\r|\n/u)) {
    lines.push(`data: ${line}`);
  }
  return `${prefix}${lines.join("\n")}\n\n`;
}

const encoder = new TextEncoder();

function sseHeaders(): Headers {
  return new Headers({
    "cache-control": "no-cache",
    "content-type": "text/event-stream; charset=utf-8",
  });
}

type NextOutcome<T> =
  | { chunk: string | null; kind: "close" }
  | { error: unknown; kind: "error" }
  | { kind: "value"; value: T };

async function nextOutcome<T>(
  iterator: AsyncIterator<T>,
  onThrow: ((error: unknown) => string | null) | undefined,
): Promise<NextOutcome<T>> {
  try {
    const next = await iterator.next();
    return next.done === true
      ? { chunk: null, kind: "close" }
      : { kind: "value", value: next.value };
  } catch (error) {
    return onThrow === undefined
      ? { error, kind: "error" }
      : { chunk: onThrow(error), kind: "close" };
  }
}

function streamEvents<T>(
  iterator: AsyncIterator<T>,
  toChunk: (item: T) => string | null,
  onThrow?: (error: unknown) => string | null,
): Response {
  const stream = new ReadableStream<Uint8Array>({
    cancel: async (): Promise<void> => {
      await iterator.return?.();
    },
    pull: async (controller): Promise<void> => {
      for (;;) {
        const outcome = await nextOutcome(iterator, onThrow);
        if (outcome.kind === "error") {
          controller.error(outcome.error);
          return;
        }
        if (outcome.kind === "close") {
          if (outcome.chunk !== null) {
            controller.enqueue(encoder.encode(outcome.chunk));
          }
          controller.close();
          return;
        }
        const chunk = toChunk(outcome.value);
        if (chunk !== null) {
          controller.enqueue(encoder.encode(chunk));
          return;
        }
      }
    },
  });
  return new Response(stream, { headers: sseHeaders() });
}

export function sseResponse(events: AsyncIterable<SseEvent>): Response {
  return streamEvents(events[Symbol.asyncIterator](), (event) => formatSseEvent(event));
}

interface SseEventCandidate {
  event?: unknown;
  data?: unknown;
  id?: unknown;
  retry?: unknown;
}

type InvalidEventListener = ((error: SseEventValidationError) => void) | undefined;

function invalidChunk(
  onInvalidEvent: InvalidEventListener,
  event: string | null,
  issue: Issue,
): null {
  if (onInvalidEvent !== undefined) {
    onInvalidEvent(createSseEventValidationError(event, [issue]));
  }
  return null;
}

function checkedSseChunk(
  events: Record<string, Schema<unknown>>,
  item: unknown,
  onInvalidEvent: InvalidEventListener,
): string | null {
  if (typeof item !== "object" || item === null) {
    return invalidChunk(onInvalidEvent, null, issueFor([], "not_an_event", { field: "event" }));
  }
  const candidate = item as SseEventCandidate;
  if (typeof candidate.event !== "string") {
    return invalidChunk(
      onInvalidEvent,
      null,
      issueFor(["event"], "invalid_event_name", { field: "event" }),
    );
  }
  const name = candidate.event,
    schema = Object.hasOwn(events, name) ? events[name] : undefined;
  if (schema === undefined) {
    return invalidChunk(
      onInvalidEvent,
      name,
      issueFor(["event"], "undeclared_event", { event: name }),
    );
  }
  if (
    candidate.id !== undefined &&
    (typeof candidate.id !== "string" || UNSAFE_FIELD.test(candidate.id))
  ) {
    return invalidChunk(onInvalidEvent, name, issueFor(["id"], "invalid_id", { field: "id" }));
  }
  if (
    candidate.retry !== undefined &&
    (typeof candidate.retry !== "number" ||
      !Number.isInteger(candidate.retry) ||
      candidate.retry < 0)
  ) {
    return invalidChunk(
      onInvalidEvent,
      name,
      issueFor(["retry"], "invalid_retry", { field: "retry" }),
    );
  }
  const result = schema.run(candidate.data);
  if (!result.ok) {
    if (onInvalidEvent !== undefined) {
      onInvalidEvent(createSseEventValidationError(name, result.issues));
    }
    return null;
  }
  const prefix = ssePrefix(name, candidate.id, candidate.retry);
  return `${prefix}data: ${stringifyEventData(result.value)}\n\n`;
}

function stringifyEventData(value: unknown): string {
  const serialized: unknown = JSON.stringify(value);
  return typeof serialized === "string" ? serialized : "null";
}

function sseErrorChunk(
  errorSchema: Schema<SseErrorData> | undefined,
  onInvalidEvent: InvalidEventListener,
  error: unknown,
): string | null {
  const message = error instanceof Error ? error.message : String(error);
  if (onInvalidEvent !== undefined) {
    onInvalidEvent(
      createSseEventValidationError("error", [{ code: "stream_error", message, path: [] }]),
    );
  }
  if (errorSchema === undefined) {
    return null;
  }
  const data: SseErrorData = { code: "stream_error", message: "the event stream failed" };
  const result = errorSchema.run(data);
  if (!result.ok) {
    if (onInvalidEvent !== undefined) {
      onInvalidEvent(createSseEventValidationError("error", result.issues));
    }
    return null;
  }
  return `event: error\ndata: ${stringifyEventData(result.value)}\n\n`;
}

export interface TypedSseOptions {
  onInvalidEvent?(error: SseEventValidationError): void;
  errorSchema?: Schema<SseErrorData> | undefined;
}

function invalidEventListenerOf(
  options: TypedSseOptions | ((error: SseEventValidationError) => void) | undefined,
): InvalidEventListener {
  if (typeof options === "function") {
    return options;
  }
  if (options?.onInvalidEvent === undefined) {
    return undefined;
  }
  return (error): void => {
    options.onInvalidEvent?.(error);
  };
}

export function typedSseResponse(
  events: Record<string, Schema<unknown>>,
  source: AsyncIterable<unknown>,
  options?: TypedSseOptions | ((error: SseEventValidationError) => void),
): Response {
  const onInvalidEvent = invalidEventListenerOf(options),
    errorSchema = typeof options === "function" ? undefined : options?.errorSchema;
  return streamEvents(
    source[Symbol.asyncIterator](),
    (item) => checkedSseChunk(events, item, onInvalidEvent),
    (error) => sseErrorChunk(errorSchema, onInvalidEvent, error),
  );
}

export interface SseStream {
  response: Response;
  send(event: SseEvent): void;
  close(): void;
}

export function createSseStream(): SseStream {
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    cancel: (): void => {
      closed = true;
    },
    start: (streamController): void => {
      controller = streamController;
    },
  });
  return {
    close: (): void => {
      if (closed) {
        return;
      }
      closed = true;
      controller?.close();
    },
    response: new Response(stream, { headers: sseHeaders() }),
    send: (event: SseEvent): void => {
      if (closed || controller === null) {
        throw new Error(
          "the SSE stream is closed: send events before close() and stop sending after it",
        );
      }
      controller.enqueue(encoder.encode(formatSseEvent(event)));
    },
  };
}
