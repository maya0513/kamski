import {
  bumpTagGenerations,
  tagGenerationOf,
  tagGenerationsMatch,
  tagGenerationsOf,
  type TagGenerationState,
} from "../packages/stores/src/tag-generations.ts";

const MAX_TRACKED = 2;
const EPOCH_SCALE = 4;
const COUNT_CAP = 2;
const EPOCH_CAP = 1;
const ENTRY_TAGS: readonly string[] = ["a", "b"];

let generation: TagGenerationState = { counts: new Map(), epoch: 0 };
let snapshot: number[] = [];
let hasSnapshot = false;
let snapshotStale = false;
let entryPresent = false;
let entryStale = false;
let entryStoredStale = false;

const applyInvalidation = (tags: readonly string[]): void => {
  const next = bumpTagGenerations(generation, tags, MAX_TRACKED);
  if (next.epoch > EPOCH_CAP) {
    return;
  }
  if (tags.some((tag) => (next.counts.get(tag) ?? 0) > COUNT_CAP)) {
    return;
  }
  const rolled = next.epoch > generation.epoch;
  generation = next;
  if (hasSnapshot && (rolled || tags.includes("a") || tags.includes("b"))) {
    snapshotStale = true;
  }
  if (tags.includes("a") || tags.includes("b")) {
    entryPresent = false;
    entryStale = true;
  }
};

export const takeSnapshot = (): void => {
  snapshot = tagGenerationsOf(generation, ENTRY_TAGS, EPOCH_SCALE);
  hasSnapshot = true;
  snapshotStale = false;
};

export const invalidate = (tag: "a" | "b" | "c"): void => {
  applyInvalidation([tag]);
};

const BATCHES: Record<"aa" | "ab" | "ac" | "bc", readonly string[]> = {
  aa: ["a", "a"],
  ab: ["a", "b"],
  ac: ["a", "c"],
  bc: ["b", "c"],
};

export const invalidateBatch = (pair: "aa" | "ab" | "ac" | "bc"): void => {
  applyInvalidation(BATCHES[pair]);
};

export const storePage = (withSnapshot: boolean): void => {
  if (withSnapshot && !hasSnapshot) {
    return;
  }
  if (
    withSnapshot &&
    !tagGenerationsMatch(generation, { epochScale: EPOCH_SCALE, snapshot, tags: ENTRY_TAGS })
  ) {
    return;
  }
  entryPresent = true;
  entryStale = false;
  entryStoredStale = withSnapshot && snapshotStale;
};

export const trackedBounded = (): boolean => generation.counts.size <= MAX_TRACKED;

export const countsBelowScale = (): boolean =>
  [...generation.counts.values()].every((count) => count >= 1 && count < EPOCH_SCALE);

export const epochBounded = (): boolean => generation.epoch <= EPOCH_CAP;

export const matchingSnapshotIsFresh = (): boolean =>
  !hasSnapshot ||
  !tagGenerationsMatch(generation, { epochScale: EPOCH_SCALE, snapshot, tags: ENTRY_TAGS }) ||
  !snapshotStale;

export const presentEntryIsFresh = (): boolean =>
  !entryPresent || (!entryStale && !entryStoredStale);

/** @always */
export const generationsNeverDecrease = (before: { generation: TagGenerationState }): boolean =>
  ["a", "b", "c"].every(
    (tag) =>
      tagGenerationOf(generation, tag, EPOCH_SCALE) >=
      tagGenerationOf(before.generation, tag, EPOCH_SCALE),
  );
