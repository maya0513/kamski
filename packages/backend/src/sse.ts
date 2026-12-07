/**
 * SSE（Server-Sent Events）の土台：イベントの整形と、ストリームを
 * Response として返すための小さな部品。
 *
 * エンドポイントは Response を直接返せるため、SSE は「整形した
 * テキストを ReadableStream に流す Response」で足りる。ここが持つ
 * のは整形（formatSseEvent）と、非同期列・手動送信の2つの流し方
 * だけであり、再接続や購読管理のような応用は持たない。
 */

/** SSE の1イベント。data は必須で、複数行は data: 行に割って送る。 */
export interface SseEvent {
  data: string;
  event?: string;
  id?: string;
  /** 再接続の間隔（ミリ秒）。クライアントへの指示として送る。 */
  retry?: number;
}

/** イベントを SSE のワイヤ形式（末尾の空行まで含む）に整形する。 */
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

/**
 * 非同期列から SSE の Response を作る。列が終わればストリームも
 * 閉じる。列が例外を投げたらストリームはエラーで閉じる（読み手に
 * 失敗が伝わる）。
 */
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

/** 手動でイベントを送る SSE ストリーム。send は close の後に呼ぶと例外。 */
export interface SseStream {
  response: Response;
  send(event: SseEvent): void;
  close(): void;
}

/** 手動送信用の SSE ストリームを作る。送った順にそのまま流れる。 */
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
