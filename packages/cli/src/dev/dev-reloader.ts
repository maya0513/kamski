import { stat } from "node:fs/promises";
import { relative } from "node:path";
import { posixPath } from "../build/posix-path.ts";
import { buildPass } from "./dev-build.ts";
import type { DevContext } from "./dev-context.ts";
import {
  snapshotSources,
  validateConventionDirs,
  watchChangeKind,
  type WatchChangeKind,
} from "./dev-watch.ts";

const DEBOUNCE_MS = 75;

export interface Reloader {
  schedule(event: string, file: string): void;
  noteWatchError(error: unknown): void;
  resync(): Promise<void>;
  dispose(): void;
}

interface PendingEntry {
  events: Set<string>;
  kind: WatchChangeKind;
  changeKind: WatchChangeKind;
}

export function createReloader(
  ctx: DevContext,
  initial: Map<string, string>,
  state: DevContext["stats"],
): Reloader {
  const stamps = initial;
  let building = false,
    dirty = false,
    dirtyNotify = false,
    disposed = false,
    pending = new Map<string, PendingEntry>(),
    timer: ReturnType<typeof setTimeout> | null = null,
    classifying: Promise<void> = Promise.resolve();
  const noteWatchError = (error: unknown): void => {
    state.watchFailures += 1;
    console.error("kamski dev: source watching failed", error);
  };
  const runBuilds = async (notify: boolean): Promise<void> => {
    if (building) {
      dirty = true;
      state.dirty = true;
      dirtyNotify ||= notify;
      return;
    }
    building = true;
    state.building = true;
    try {
      await buildPass(ctx, notify);
    } finally {
      building = false;
      state.building = false;
    }
    if (dirty) {
      dirty = false;
      state.dirty = false;
      const queuedNotify = dirtyNotify;
      dirtyNotify = false;
      await runBuilds(queuedNotify);
    }
  };
  const classifyBatch = async (batch: Map<string, PendingEntry>): Promise<boolean | null> => {
    state.watchBatches += 1;
    await validateConventionDirs(ctx);
    const entries = [...batch],
      kinds = await Promise.all(
        entries.map(async ([file, entry]): Promise<WatchChangeKind | null> => {
          const { events } = entry;
          let { kind } = entry;
          const replaced =
            stamps.has(file) && events.has("unlink") && (events.has("add") || events.has("change"));
          if (replaced) {
            kind = entry.changeKind;
          }
          if (events.size === 1 && (events.has("unlink") || events.has("unlinkDir"))) {
            stamps.delete(file);
            return kind;
          }
          const info = await stat(file).catch(() => null);
          if (info === null) {
            return stamps.delete(file) ? kind : null;
          }
          const stamp = `${info.mtimeMs}:${info.size}`;
          if (stamps.get(file) === stamp) {
            return null;
          }
          stamps.set(file, stamp);
          return kind;
        }),
      );
    let notify: boolean | null = null;
    for (const [index, kind] of kinds.entries()) {
      if (kind !== null) {
        notify = notify === true || kind === "structural";
        const [file] = entries[index] as [string, PendingEntry];
        ctx.changedFiles.push(posixPath(relative(ctx.root, file)));
      }
    }
    return notify;
  };
  const flush = (): void => {
    timer = null;
    const batch = pending;
    pending = new Map();
    classifying = classifying
      .then(async () => {
        if (disposed) {
          return;
        }
        const notify = await classifyBatch(batch);
        if (notify !== null) {
          runBuilds(notify).catch(noteWatchError);
        }
      })
      .catch(noteWatchError);
  };
  const schedule = (event: string, file: string): void => {
    const eventKind = watchChangeKind(ctx, event, file);
    if (disposed || eventKind === null) {
      return;
    }
    const entry = pending.get(file) ?? {
      changeKind: watchChangeKind(ctx, "change", file) as WatchChangeKind,
      events: new Set<string>(),
      kind: eventKind,
    };
    entry.events.add(event);
    if (eventKind === "structural") {
      entry.kind = "structural";
    }
    pending.set(file, entry);
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, DEBOUNCE_MS);
    timer.unref();
  };
  return {
    dispose(): void {
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = new Map();
    },
    noteWatchError,
    async resync(): Promise<void> {
      const current = await snapshotSources(ctx);
      for (const [file, stamp] of current) {
        if (stamps.get(file) !== stamp) {
          schedule(stamps.has(file) ? "change" : "add", file);
        }
      }
      for (const file of stamps.keys()) {
        if (!current.has(file)) {
          schedule("unlink", file);
        }
      }
    },
    schedule,
  };
}
