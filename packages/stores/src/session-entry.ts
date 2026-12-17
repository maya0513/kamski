export interface SessionStoreSetOptions {
  ttlSeconds?: number | undefined;
}

export function sessionExpiresAt(
  now: number,
  options: SessionStoreSetOptions | undefined,
): number | undefined {
  return options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000;
}

export interface SessionEntryState<T> {
  data: T;
  expiresAt: number | undefined;
}

export function liveSessionEntry<T>(
  entry: SessionEntryState<T> | undefined,
  now: number,
): SessionEntryState<T> | undefined {
  return entry === undefined || (entry.expiresAt !== undefined && entry.expiresAt <= now)
    ? undefined
    : entry;
}

export function sessionEntryAfterSet<T>(
  data: T,
  now: number,
  options: SessionStoreSetOptions | undefined,
): SessionEntryState<T> {
  return { data, expiresAt: sessionExpiresAt(now, options) };
}

export function sessionEntryAfterUpdate<T>(
  entry: SessionEntryState<T> | undefined,
  update: { data: T; now: number; options: SessionStoreSetOptions | undefined },
): { entry: SessionEntryState<T> | undefined; updated: boolean } {
  return liveSessionEntry(entry, update.now) === undefined
    ? { entry: undefined, updated: false }
    : { entry: sessionEntryAfterSet(update.data, update.now, update.options), updated: true };
}
