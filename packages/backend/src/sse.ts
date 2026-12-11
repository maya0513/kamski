import type { Issue, Schema } from "./validation/schema.ts";

export interface SseEvent {
  data: string;
  event?: string;
  id?: string;
  retry?: number;
}

export class SseEventValidationError extends Error {
  public readonly event: string | null;
  public readonly issues: Issue[];

  public constructor(event: string | null, issues: Issue[]) {
    super(
      event === null
        ? `an sse event failed validation and was dropped: ${issues.map((issue) => issue.message).join("; ")}`
        : `sse event "${event}" failed validation and was dropped: ${issues.map((issue) => issue.message).join("; ")}`,
    );
    this.name = "SseEventValidationError";
    this.event = event;
    this.issues = issues;
  }
}

const LINE_BREAK = /[\r\n]/u;

const UNSAFE_FIELD = /[\r\n\0]/u;

function assertSseField(name: "event" | "id", value: string | undefined): void {
  if (value !== undefined && UNSAFE_FIELD.test(value)) {
    throw new TypeError(`sse ${name} must not contain CR, LF, or NUL`);
  }
}

function assertSseRetry(retry: number | undefined): void {
  if (retry !== undefined && (!Number.isInteger(retry) || retry < 0)) {
    throw new TypeError("sse retry must be a non-negative integer");
  }
}

export function formatSseEvent(event: SseEvent): string {
  assertSseField("event", event.event);
  assertSseField("id", event.id);
  assertSseRetry(event.retry);
  if (!LINE_BREAK.test(event.data)) {
    let out = "";
    if (event.event !== undefined) {
      out += `event: ${event.event}\n`;
    }
    if (event.id !== undefined) {
      out += `id: ${event.id}\n`;
    }
    if (event.retry !== undefined) {
      out += `retry: ${event.retry}\n`;
    }
    return `${out}data: ${event.data}\n\n`;
  }
  const lines: string[] = [];
  if (event.event !== undefined) {
    lines.push(`event: ${event.event}`);
  }
  if (event.id !== undefined) {
    lines.push(`id: ${event.id}`);
  }
  if (event.retry !== undefined) {
    lines.push(`retry: ${event.retry}`);
  }
  for (const line of event.data.split(/\r\n|\r|\n/u)) {
    lines.push(`data: ${line}`);
  }
  return `${lines.join("\n")}\n\n`;
}

const encoder = new TextEncoder();

function sseHeaders(): Headers {
  return new Headers({
    "cache-control": "no-cache",
    "content-type": "text/event-stream; charset=utf-8",
  });
}

function streamEvents<T>(
  iterator: AsyncIterator<T>,
  toChunk: (item: T) => string | null,
): Response {
  const stream = new ReadableStream<Uint8Array>({
    cancel: async (): Promise<void> => {
      await iterator.return?.();
    },
    pull: async (controller): Promise<void> => {
      for (;;) {
        const next = await iterator.next();
        if (next.done === true) {
          controller.close();
          return;
        }
        const chunk = toChunk(next.value);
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

function checkedSseChunk(
  events: Record<string, Schema<unknown>>,
  item: unknown,
  onInvalidEvent: (error: SseEventValidationError) => void,
): string | null {
  if (typeof item !== "object" || item === null) {
    onInvalidEvent(
      new SseEventValidationError(null, [
        { code: "not_an_event", message: "イベントはオブジェクトでなければなりません", path: [] },
      ]),
    );
    return null;
  }
  const candidate = item as SseEventCandidate;
  if (typeof candidate.event !== "string") {
    onInvalidEvent(
      new SseEventValidationError(null, [
        {
          code: "invalid_event_name",
          message: "イベント名は文字列でなければなりません",
          path: ["event"],
        },
      ]),
    );
    return null;
  }
  const name = candidate.event,
    schema = Object.hasOwn(events, name) ? events[name] : undefined;
  if (schema === undefined) {
    onInvalidEvent(
      new SseEventValidationError(name, [
        {
          code: "undeclared_event",
          message: `${name} は宣言されていないイベントです`,
          path: ["event"],
        },
      ]),
    );
    return null;
  }
  if (
    candidate.id !== undefined &&
    (typeof candidate.id !== "string" || UNSAFE_FIELD.test(candidate.id))
  ) {
    onInvalidEvent(
      new SseEventValidationError(name, [
        { code: "invalid_id", message: "id は文字列でなければなりません", path: ["id"] },
      ]),
    );
    return null;
  }
  if (
    candidate.retry !== undefined &&
    (typeof candidate.retry !== "number" ||
      !Number.isInteger(candidate.retry) ||
      candidate.retry < 0)
  ) {
    onInvalidEvent(
      new SseEventValidationError(name, [
        { code: "invalid_retry", message: "retry は数値でなければなりません", path: ["retry"] },
      ]),
    );
    return null;
  }
  const result = schema.run(candidate.data);
  if (!result.ok) {
    onInvalidEvent(new SseEventValidationError(name, result.issues));
    return null;
  }
  let out = `event: ${name}\n`;
  if (candidate.id !== undefined) {
    out += `id: ${candidate.id}\n`;
  }
  if (candidate.retry !== undefined) {
    out += `retry: ${candidate.retry}\n`;
  }
  return `${out}data: ${stringifyEventData(result.value)}\n\n`;
}

function stringifyEventData(value: unknown): string {
  const serialized: unknown = JSON.stringify(value);
  return typeof serialized === "string" ? serialized : "null";
}

export function typedSseResponse(
  events: Record<string, Schema<unknown>>,
  source: AsyncIterable<unknown>,
  onInvalidEvent: (error: SseEventValidationError) => void,
): Response {
  return streamEvents(source[Symbol.asyncIterator](), (item) =>
    checkedSseChunk(events, item, onInvalidEvent),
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
        throw new Error("cannot send to a closed SSE stream");
      }
      controller.enqueue(encoder.encode(formatSseEvent(event)));
    },
  };
}
