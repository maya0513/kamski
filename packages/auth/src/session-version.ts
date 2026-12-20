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

interface RevalidateArgs<T, Ctx> {
  ctx: Ctx;
  store: SessionStore<T>;
  version: SessionVersionOptions<T, Ctx> | undefined;
  ttlSeconds: number | undefined;
  updateExisting: UpdateExisting<T>;
  id: string;
  data: T;
  expiresAt: number | undefined;
}

export async function revalidateData<T, Ctx>(args: RevalidateArgs<T, Ctx>): Promise<T | null> {
  const { ctx, store, version, ttlSeconds, updateExisting, id, data, expiresAt } = args;
  if (version === undefined) {
    return data;
  }
  if (ctx === undefined) {
    throw new Error(
      "session version check requires the app ctx: readSession(request, ctx) and requireSession(request, ctx, redirectTo) pass ctx to version.current(data, ctx), and a ctx-less read would skip the version check",
    );
  }
  const current = await version.current(data, ctx);
  if (version.of(data) >= current) {
    return data;
  }
  const refreshed = version.refresh === undefined ? null : await version.refresh(data, ctx);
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

export function assertSessionVersion<T, Ctx>(
  version: SessionVersionOptions<T, Ctx> | undefined,
): void {
  if (
    version !== undefined &&
    (typeof version.of !== "function" ||
      typeof version.current !== "function" ||
      (version.refresh !== undefined && typeof version.refresh !== "function"))
  ) {
    throw new TypeError(
      "session version must declare of and current functions, and refresh as a function when declared",
    );
  }
}
