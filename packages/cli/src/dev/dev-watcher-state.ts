import { buildPass } from "./dev-build.ts";
import type { DevContext } from "./dev-context.ts";
import { snapshotSources, validateConventionDirs, watchChangeKind } from "./dev-watch.ts";

export interface WatcherState {
  building: boolean;
  classifying: boolean;
  closed: boolean;
  debounce: ReturnType<typeof setTimeout> | null;
  pendingEvents: { event: string; file: string }[];
  queueBuild(notify: boolean): void;
  queuedNotify: boolean | null;
  runBuild(notify?: boolean): Promise<void>;
  schedule(): void;
  snapshot: Map<string, string>;
  started: boolean;
}

async function snapshotOrCurrent(
  ctx: DevContext,
  current: Map<string, string>,
): Promise<Map<string, string>> {
  try {
    return await snapshotSources(ctx);
  } catch {
    return current;
  }
}

export function createWatcherState(ctx: DevContext): WatcherState {
  const state = {
    building: false,
    classifying: false,
    closed: false,
    debounce: null,
    pendingEvents: [],
    queuedNotify: null,
    snapshot: new Map<string, string>(),
    started: false,
  } as unknown as WatcherState;
  state.runBuild = async (notify?: boolean): Promise<void> => {
    state.building = true;
    ctx.stats.building = true;
    const before = state.snapshot;
    try {
      await buildPass(ctx, notify);
    } catch {
      if (notify !== undefined) {
        ctx.stats.watchFailures += 1;
      }
    }
    state.snapshot = await snapshotOrCurrent(ctx, state.snapshot);
    state.building = false;
    ctx.stats.building = false;
    const changedDuring = [...new Set([...before.keys(), ...state.snapshot.keys()])].filter(
      (file) => before.get(file) !== state.snapshot.get(file),
    );
    if (changedDuring.some((file) => watchChangeKind(ctx, "change", file) === "structural")) {
      state.queuedNotify = true;
      ctx.stats.dirty = true;
      ctx.changedFiles.push(...changedDuring);
    }
    if (state.queuedNotify !== null && !state.closed) {
      const next = state.queuedNotify;
      state.queuedNotify = null;
      ctx.stats.dirty = false;
      await state.runBuild(next);
    }
  };
  state.queueBuild = (notify: boolean): void => {
    if (state.closed) {
      return;
    }
    if (state.building || state.classifying) {
      state.queuedNotify = state.queuedNotify === true || notify;
      ctx.stats.dirty = true;
      return;
    }
    void state.runBuild(notify);
  };
  const isClosed = (): boolean => state.closed;
  const classifyOnce = async (events: { event: string; file: string }[]): Promise<void> => {
    if (state.closed) {
      return;
    }
    state.classifying = true;
    try {
      await validateConventionDirs(ctx);
      const next = await snapshotSources(ctx);
      const changed: string[] = [];
      let notify: boolean | null = null;
      let effective = false;
      const seen = new Set<string>();
      for (const { event, file } of events) {
        const atomic =
          next.has(file) && events.some((other) => other.file === file && other.event !== event);
        const kind = watchChangeKind(ctx, atomic ? "change" : event, file);
        if (kind === null) {
          if (!(
            event === "change" &&
            next.has(file) &&
            state.snapshot.has(file) &&
            state.snapshot.get(file) === next.get(file)
          )) {
            effective = true;
          }
        }
        const inNext = next.has(file);
        const inPrev = state.snapshot.has(file);
        const stampChanged = inNext && inPrev && state.snapshot.get(file) !== next.get(file);
        if (event === "change" && !inNext && !inPrev) {
          continue;
        }
        if (inNext && inPrev && !stampChanged) {
          continue;
        }
        effective = true;
        if (!seen.has(file)) {
          seen.add(file);
          changed.push(file);
        }
        notify = notify === true || kind === "structural";
      }
      state.snapshot = next;
      if (effective) {
        ctx.stats.watchBatches += 1;
      }
      if (notify === null) {
        return;
      }
      ctx.changedFiles.push(...changed);
      state.classifying = false;
      if (isClosed()) {
        void state.runBuild(notify);
      } else {
        state.queueBuild(notify);
      }
    } catch {
      ctx.stats.watchFailures += 1;
      state.snapshot = await snapshotOrCurrent(ctx, state.snapshot);
    } finally {
      state.classifying = false;
      if (state.queuedNotify !== null && !state.building) {
        const nextNotify = state.queuedNotify;
        state.queuedNotify = null;
        ctx.stats.dirty = false;
        void state.runBuild(nextNotify);
      }
    }
  };
  const pendingClassify: { event: string; file: string }[][] = [];
  const classify = async (events: { event: string; file: string }[]): Promise<void> => {
    if (state.classifying) {
      pendingClassify.push(events);
      return;
    }
    await classifyOnce(events);
    while (pendingClassify.length > 0) {
      await classifyOnce(pendingClassify.shift() as { event: string; file: string }[]);
    }
  };
  state.schedule = (): void => {
    if (state.debounce !== null) {
      clearTimeout(state.debounce);
    }
    state.debounce = setTimeout(() => {
      state.debounce = null;
      const events = state.pendingEvents;
      state.pendingEvents = [];
      void classify(events);
    }, 60);
  };
  return state;
}
