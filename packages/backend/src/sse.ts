import type { Issue, Schema } from "@kamski-js/validation";

export interface SseEvent {
  data: string;
  event?: string;
  id?: string;
  retry?: number;
}

export interface SseStream {
  close(): void;
  response: Response;
  send(event: SseEvent): void;
}

export interface SseEventValidationError extends Error {
  readonly event: string | null;
  readonly issues: Issue[];
  readonly kind: "sse-event-validation";
}

const ERROR_BRAND = Symbol.for("kamski.sseEventValidationError");

export function createSseEventValidationError(
  event: string | null,
  issues: Issue[],
): SseEventValidationError {
  const base =
    event === null
      ? "an sse event failed validation and was dropped"
      : `sse event "${event}" failed validation and was dropped`;
  const message =
    issues.length > 0 ? `${base}: ${issues.map((issue) => issue.message).join("; ")}` : base;
  const error = new Error(message) as SseEventValidationError;
  Object.defineProperties(error, {
    [ERROR_BRAND]: { value: true },
    event: { enumerable: true, value: event },
    issues: { enumerable: true, value: issues },
    kind: { enumerable: true, value: "sse-event-validation" },
    name: { value: "SseEventValidationError" },
  });
  return error;
}

export function isSseEventValidationError(value: unknown): value is SseEventValidationError {
  return (
    typeof value === "object" &&
    value !== null &&
    Reflect.get(value, ERROR_BRAND) === true &&
    Reflect.get(value, "kind") === "sse-event-validation" &&
    Array.isArray(Reflect.get(value, "issues"))
  );
}

export function formatSseEvent(event: SseEvent): string {
  const lines: string[] = [];
  if (event.event !== undefined) {
    if (typeof event.event !== "string") {
      throw new TypeError("sse event must not contain CR, LF, or NUL");
    }
    if (/[\r\n\0]/u.test(event.event)) {
      throw new Error("sse event must not contain CR, LF, or NUL");
    }
    lines.push(`event: ${event.event}`);
  }
  if (event.id !== undefined) {
    if (typeof event.id !== "string") {
      throw new TypeError("sse id must not contain CR, LF, or NUL");
    }
    if (/[\r\n\0]/u.test(event.id)) {
      throw new Error("sse id must not contain CR, LF, or NUL");
    }
    lines.push(`id: ${event.id}`);
  }
  if (event.retry !== undefined) {
    if (typeof event.retry !== "number") {
      throw new TypeError("sse retry must be a non-negative integer");
    }
    if (!Number.isInteger(event.retry) || event.retry < 0) {
      throw new Error("sse retry must be a non-negative integer");
    }
    lines.push(`retry: ${event.retry}`);
  }
  for (const line of event.data.split(/\r\n|\r|\n/u)) {
    lines.push(`data: ${line}`);
  }
  return `${lines.join("\n")}\n\n`;
}

const SSE_HEADERS = {
  "cache-control": "no-cache",
  "content-type": "text/event-stream; charset=utf-8",
};

export function sseResponse(events: AsyncIterable<SseEvent>): Response {
  const iterator = events[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async cancel() {
      await iterator.return?.();
    },
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(formatSseEvent(next.value)));
    },
  });
  return new Response(stream, { headers: SSE_HEADERS });
}

export function createSseStream(): SseStream {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      closed = true;
    },
    start(streamController) {
      controller = streamController;
    },
  });
  return {
    close(): void {
      if (!closed) {
        closed = true;
        controller?.close();
      }
    },
    response: new Response(stream, { headers: SSE_HEADERS }),
    send(event: SseEvent): void {
      if (closed) {
        throw new Error("the SSE stream is closed");
      }
      controller?.enqueue(encoder.encode(formatSseEvent(event)));
    },
  };
}

export interface TypedSseOptions {
  errorSchema?: Schema<unknown> | undefined;
  onInvalidEvent?: ((error: SseEventValidationError) => void) | undefined;
}

function eventIssue(
  code: string,
  message: string,
  params: Record<string, string | number | boolean | readonly string[]>,
  path: (string | number)[] = ["event"],
): Issue {
  return { code, message, params, path };
}

export function typedSseResponse(
  events: Record<string, Schema<unknown>>,
  source: AsyncIterable<unknown>,
  optionsOrListener?: TypedSseOptions | ((error: SseEventValidationError) => void),
): Response {
  const options: TypedSseOptions =
    typeof optionsOrListener === "function"
      ? { onInvalidEvent: optionsOrListener }
      : (optionsOrListener ?? {});
  const report = (event: string | null, issues: Issue[]): void => {
    options.onInvalidEvent?.(createSseEventValidationError(event, issues));
  };
  async function* formatted(): AsyncGenerator<SseEvent> {
    try {
      for await (const item of source) {
        const event = validateEvent(events, item, report);
        if (event !== null) {
          yield event;
        }
      }
    } catch (error) {
      const originalMessage = error instanceof Error ? error.message : String(error);
      const failure = {
        code: "stream_error",
        message: "the event stream failed",
      };
      const schema = options.errorSchema;
      if (schema === undefined) {
        report("error", [{ code: "stream_error", message: originalMessage, path: [] }]);
        return;
      }
      const result = schema.run(failure);
      if (!result.ok) {
        report("error", result.issues);
        report("error", [{ code: "stream_error", message: originalMessage, path: [] }]);
        return;
      }
      report("error", [{ code: "stream_error", message: originalMessage, path: [] }]);
      yield { data: JSON.stringify(result.value ?? null), event: "error" };
    }
  }
  return sseResponse(formatted());
}

function validateEvent(
  events: Record<string, Schema<unknown>>,
  item: unknown,
  report: (event: string | null, issues: Issue[]) => void,
): SseEvent | null {
  if (typeof item !== "object" || item === null) {
    report(null, [
      eventIssue("not_an_event", "an sse event must be an object", { field: "event" }, []),
    ]);
    return null;
  }
  const record = item as Record<string, unknown>;
  if (typeof record.event !== "string") {
    report(null, [
      eventIssue("invalid_event_name", "an sse event name must be a string", { field: "event" }),
    ]);
    return null;
  }
  const name = record.event;
  if (!Object.hasOwn(events, name)) {
    report(name, [
      eventIssue("undeclared_event", `"${name}" is not a declared event`, {
        event: name,
      }),
    ]);
    return null;
  }
  if (record.id !== undefined && (typeof record.id !== "string" || /[\r\n\0]/u.test(record.id))) {
    report(name, [
      eventIssue("invalid_id", "an sse event id must not contain CR, LF, or NUL", { field: "id" }, [
        "id",
      ]),
    ]);
    return null;
  }
  if (
    record.retry !== undefined &&
    (typeof record.retry !== "number" || !Number.isInteger(record.retry) || record.retry < 0)
  ) {
    report(name, [
      eventIssue(
        "invalid_retry",
        "an sse event retry must be a non-negative integer",
        { field: "retry" },
        ["retry"],
      ),
    ]);
    return null;
  }
  const schema = events[name] as Schema<unknown>;
  const result = schema.run(record.data);
  if (!result.ok) {
    report(name, result.issues);
    return null;
  }
  return {
    data: JSON.stringify(result.value ?? null),
    event: name,
    ...(record.id === undefined ? {} : { id: record.id }),
    ...(record.retry === undefined ? {} : { retry: record.retry }),
  };
}
