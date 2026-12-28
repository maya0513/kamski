export interface SessionEntry<T> {
  data: T;
  expiresAt: number | undefined;
}

export interface SessionSetOptions {
  ttlSeconds?: number | undefined;
}

export function liveSessionEntry<T>(
  entry: SessionEntry<T> | undefined,
  now: number,
): SessionEntry<T> | undefined {
  return entry === undefined || sessionEntryExpired(entry, now) ? undefined : entry;
}

export function sessionEntryExpired(
  entry: { expiresAt?: unknown },
  now: number = Date.now(),
): boolean {
  return typeof entry.expiresAt === "number" && entry.expiresAt <= now;
}

export function sessionEntryAfterSet<T>(
  data: T,
  now: number,
  options: SessionSetOptions | undefined,
): SessionEntry<T> {
  return {
    data,
    expiresAt: options?.ttlSeconds === undefined ? undefined : now + options.ttlSeconds * 1000,
  };
}

export function sessionEntryAfterUpdate<T>(
  entry: SessionEntry<T> | undefined,
  update: { data: T; now: number; options: SessionSetOptions | undefined },
): { entry: SessionEntry<T> | undefined; updated: boolean } {
  if (liveSessionEntry(entry, update.now) === undefined) {
    return { entry: undefined, updated: false };
  }
  return {
    entry: sessionEntryAfterSet(update.data, update.now, update.options),
    updated: true,
  };
}

export function decodeSessionRow<T>(
  data: unknown,
  expiresAt: unknown,
  now: number = Date.now(),
): SessionEntry<T> | undefined {
  if (typeof data !== "string") {
    return undefined;
  }
  const expiry =
    typeof expiresAt === "number" && Number.isFinite(expiresAt) ? expiresAt : undefined;
  if (expiry !== undefined && expiry <= now) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(data);
    return { data: parsed as T, expiresAt: expiry };
  } catch {
    return undefined;
  }
}
