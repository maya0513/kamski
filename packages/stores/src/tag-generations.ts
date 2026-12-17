export const MAX_TAG_GENERATIONS = 4096;

export const TAG_GENERATION_EPOCH_SCALE = 2 ** 32;

export function tagGenerationEpochOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

export function tagGenerationCountOf(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

export function tagGenerationValue(epoch: number, count: number): number {
  return epoch * TAG_GENERATION_EPOCH_SCALE + count;
}

export interface TagGenerationState {
  counts: ReadonlyMap<string, number>;
  epoch: number;
}

export function initialTagGenerationState(): TagGenerationState {
  return { counts: new Map(), epoch: 0 };
}

export function tagGenerationOf(state: TagGenerationState, tag: string): number {
  return tagGenerationValue(state.epoch, state.counts.get(tag) ?? 0);
}

export function tagGenerationsOf(state: TagGenerationState, tags: readonly string[]): number[] {
  return tags.map((tag) => tagGenerationOf(state, tag));
}

export function tagGenerationsMatch(
  state: TagGenerationState,
  tags: readonly string[],
  snapshot: readonly number[],
): boolean {
  return tags.every((tag, index) => tagGenerationOf(state, tag) === snapshot[index]);
}

export function bumpTagGenerations(
  state: TagGenerationState,
  tags: readonly string[],
): TagGenerationState {
  let { epoch } = state;
  const counts = new Map(state.counts);
  for (const tag of tags.length <= 1 ? tags : new Set(tags)) {
    if (!counts.has(tag) && counts.size >= MAX_TAG_GENERATIONS) {
      epoch += 1;
      counts.clear();
    }
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return { counts, epoch };
}

export function assertTagGenerations(
  tags: readonly string[],
  tagGenerations: readonly number[] | undefined,
): void {
  if (tagGenerations === undefined) {
    return;
  }
  if (tagGenerations.some((generation) => typeof generation !== "number")) {
    throw new TypeError(
      "page cache tagGenerations must hold one non-negative integer generation per tag",
    );
  }
  if (
    tagGenerations.length !== tags.length ||
    tagGenerations.some((generation) => !Number.isInteger(generation) || generation < 0)
  ) {
    throw new Error(
      "page cache tagGenerations must hold one non-negative integer generation per tag",
    );
  }
}
