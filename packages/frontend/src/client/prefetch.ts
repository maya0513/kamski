import { readCsrfToken } from "./csrf-cookie.ts";

let epoch = 0;
let taintCount = 0;
const captures = new Set<object>();

export function prefetchEpoch(): number {
  return epoch;
}

export function invalidatePrefetches(): void {
  epoch += 1;
}

export function authSnapshot(): string | null {
  return readCsrfToken();
}

export function responseCacheable(headers: Headers): boolean {
  const cacheControl = headers.get("cache-control") ?? "";
  if (/(?:^|,)\s*(?:no-store|private)\b/iu.test(cacheControl)) {
    return false;
  }
  if (headers.get("set-cookie") !== null) {
    return false;
  }
  const setCookies = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  return setCookies.length === 0;
}

export function notePrefetchResponse(headers: Headers): void {
  if (captures.size > 0 && !responseCacheable(headers)) {
    taintCount += 1;
  }
}

export function beginPrefetchCapture(): { finish(): boolean } {
  const token = {};
  const start = taintCount;
  captures.add(token);
  return {
    finish(): boolean {
      captures.delete(token);
      return taintCount === start;
    },
  };
}

export interface PrefetchEntry<T> {
  auth: string | null;
  epoch: number;
  expires: number;
  value: T;
}

export function freshPrefetch<T>(store: Map<string, PrefetchEntry<T>>, key: string): T | undefined {
  const entry = store.get(key);
  if (entry === undefined) {
    return undefined;
  }
  if (entry.epoch !== epoch || entry.auth !== authSnapshot() || entry.expires <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  store.delete(key);
  return entry.value;
}

export function retainPrefetch<T>(args: {
  freshMs: number;
  key: string;
  startedEpoch: number;
  store: Map<string, PrefetchEntry<T>>;
  value: T;
}): void {
  const { freshMs, key, startedEpoch, store, value } = args;
  if (startedEpoch !== epoch) {
    return;
  }
  store.set(key, { auth: authSnapshot(), epoch, expires: Date.now() + freshMs, value });
}
