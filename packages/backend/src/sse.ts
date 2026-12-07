export interface SseEvent {
  data: string;
  event?: string;
  id?: string;
  retry?: number;
}

export function formatSseEvent(event: SseEvent): string {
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

export function sseResponse(events: AsyncIterable<SseEvent>): Response {
  const iterator = events[Symbol.asyncIterator]();
  const stream = new ReadableStream<Uint8Array>({
    cancel: async (): Promise<void> => {
      await iterator.return?.();
    },
    pull: async (controller): Promise<void> => {
      const next = await iterator.next();
      if (next.done === true) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(formatSseEvent(next.value)));
    },
  });
  return new Response(stream, { headers: sseHeaders() });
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
