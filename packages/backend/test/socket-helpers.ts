import type { SocketTransport } from "../src/index.ts";

export interface FakeTransport {
  transport: SocketTransport;
  sent: string[];
  closed: [number | undefined, string | undefined][];
  receive(text: string): void;
  drop(): void;
}

export function fakeTransport(): FakeTransport {
  const sent: string[] = [];
  const closed: [number | undefined, string | undefined][] = [];
  let messageListener: ((text: string) => void) | undefined;
  let closeListener: (() => void) | undefined;
  return {
    closed,
    drop(): void {
      closeListener?.();
    },
    receive(text): void {
      messageListener?.(text);
    },
    sent,
    transport: {
      close(code, reason): void {
        closed.push([code, reason]);
      },
      onClose(listener): void {
        closeListener = listener;
      },
      onMessage(listener): void {
        messageListener = listener;
      },
      send(text): void {
        sent.push(text);
      },
    },
  };
}
