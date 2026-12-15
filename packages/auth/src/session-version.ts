import { sessionEntryExpired } from "@kamski-js/stores/internal";
import type { SessionStore } from "@kamski-js/stores";
import type { SessionVersionOptions } from "./session.ts";

export type UpdateExisting<T> = (
  id: string,
  data: T,
  ttlSeconds: number | undefined,
) => Promise<boolean>;

export function createUpdateExisting<T>(store: SessionStore<T>): UpdateExisting<T> {
  return async (id, data, ttlSeconds) => {
    if (store.updateIfPresent !== undefined) {
      return store.updateIfPresent(id, data, { ttlSeconds });
    }
    const existing = await store.get(id);
    if (existing === undefined || sessionEntryExpired(existing)) {
      return false;
    }
    await store.set(id, data, { ttlSeconds });
    return true;
  };
}

interface RevalidateArgs<T> {
  store: SessionStore<T>;
  version: SessionVersionOptions<T> | undefined;
  ttlSeconds: number | undefined;
  updateExisting: UpdateExisting<T>;
  id: string;
  data: T;
  expiresAt: number | undefined;
}

export async function revalidateData<T>(args: RevalidateArgs<T>): Promise<T | null> {
  const { store, version, ttlSeconds, updateExisting, id, data, expiresAt } = args;
  if (version === undefined) {
    return data;
  }
  const current = await version.current(data);
  if (version.of(data) >= current) {
    return data;
  }
  const refreshed = await version.refresh(data);
  if (refreshed === null || version.of(refreshed) < current) {
    await store.delete(id);
    return null;
  }
  const remainingTtl = expiresAt === undefined ? ttlSeconds : (expiresAt - Date.now()) / 1000;
  if (!(await updateExisting(id, refreshed, remainingTtl))) {
    return null;
  }
  return refreshed;
}

export function assertSessionVersion<T>(version: SessionVersionOptions<T> | undefined): void {
  if (
    version !== undefined &&
    (typeof version.of !== "function" ||
      typeof version.current !== "function" ||
      typeof version.refresh !== "function")
  ) {
    throw new TypeError("session version must declare of, current, and refresh functions");
  }
}
