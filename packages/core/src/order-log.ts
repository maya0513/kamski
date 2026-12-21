export interface OrderLog {
  head: number;
  keys: string[];
  seqs: number[];
}

export function createOrderLog(): OrderLog {
  return { head: 0, keys: [], seqs: [] };
}

export function clearOrderLog(log: OrderLog): void {
  log.head = 0;
  log.keys = [];
  log.seqs = [];
}

export function recordOrder(
  log: OrderLog,
  entries: ReadonlyMap<string, { order: number }>,
  entry: { key: string; order: number },
): void {
  log.keys.push(entry.key);
  log.seqs.push(entry.order);
  if (log.keys.length > 8192) {
    const live = [...entries].toSorted((a, b) => a[1].order - b[1].order);
    log.keys = live.map(([liveKey]) => liveKey);
    log.seqs = live.map(([, liveEntry]) => liveEntry.order);
    log.head = 0;
  } else if (log.head >= 1024 && log.head * 2 >= log.keys.length) {
    log.keys = log.keys.slice(log.head);
    log.seqs = log.seqs.slice(log.head);
    log.head = 0;
  }
}

export function shiftOrderLog(log: OrderLog): { key: string; order: number } | null {
  const key = log.keys[log.head],
    order = log.seqs[log.head];
  if (key === undefined || order === undefined) {
    return null;
  }
  log.head += 1;
  return { key, order };
}
