import {
  bumpTagGenerations,
  initialTagGenerationState,
  tagGenerationsMatch,
  tagGenerationsOf,
  type TagGenerationState,
} from "./tag-generations.ts";

const MAX_TRACKED = 2,
  EPOCH_SCALE = 4,
  TAGS = ["a", "b"];

let state: TagGenerationState = initialTagGenerationState(),
  snapshot: number[] = tagGenerationsOf(state, TAGS, EPOCH_SCALE),
  entryGenerations: number[] | undefined;

export function takeSnapshot(): void {
  snapshot = tagGenerationsOf(state, TAGS, EPOCH_SCALE);
}

export function storePage(fresh: boolean): void {
  const generations = fresh ? tagGenerationsOf(state, TAGS, EPOCH_SCALE) : snapshot;
  entryGenerations = tagGenerationsMatch(state, {
    epochScale: EPOCH_SCALE,
    snapshot: generations,
    tags: TAGS,
  })
    ? generations
    : undefined;
}

export function invalidate(tag: string): void {
  state = bumpTagGenerations(state, [tag], {
    epochScale: EPOCH_SCALE,
    maxTracked: MAX_TRACKED,
  });
  if (
    entryGenerations !== undefined &&
    !tagGenerationsMatch(state, {
      epochScale: EPOCH_SCALE,
      snapshot: entryGenerations,
      tags: TAGS,
    })
  ) {
    entryGenerations = undefined;
  }
}

export function invalidateBatch(tags: string): void {
  for (const tag of tags) {
    invalidate(tag);
  }
}

export function trackedBounded(): boolean {
  return state.counts.size <= MAX_TRACKED;
}

export function countsBelowScale(): boolean {
  return [...state.counts.values()].every((count) => count < EPOCH_SCALE);
}

export function epochBounded(): boolean {
  return state.epoch <= 2;
}

export function matchingSnapshotIsFresh(): boolean {
  return (
    !tagGenerationsMatch(state, {
      epochScale: EPOCH_SCALE,
      snapshot,
      tags: TAGS,
    }) || presentEntryIsFresh()
  );
}

export function presentEntryIsFresh(): boolean {
  return (
    entryGenerations === undefined ||
    tagGenerationsMatch(state, {
      epochScale: EPOCH_SCALE,
      snapshot: entryGenerations,
      tags: TAGS,
    })
  );
}
