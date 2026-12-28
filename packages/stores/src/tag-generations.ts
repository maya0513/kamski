export const MAX_TAG_GENERATIONS = 4096;
export const TAG_GENERATION_EPOCH_SCALE = 4_294_967_296;

export interface TagGenerationState {
  counts: Map<string, number>;
  epoch: number;
}

export function initialTagGenerationState(): TagGenerationState {
  return { counts: new Map(), epoch: 0 };
}

export function tagGenerationsOf(
  state: TagGenerationState,
  tags: readonly string[],
  epochScale: number = TAG_GENERATION_EPOCH_SCALE,
): number[] {
  return tags.map((tag) => state.epoch * epochScale + (state.counts.get(tag) ?? 0));
}

export function tagGenerationsMatch(
  state: TagGenerationState,
  options: {
    epochScale?: number;
    snapshot: readonly number[];
    tags: readonly string[];
  },
): boolean {
  const current = tagGenerationsOf(state, options.tags, options.epochScale);
  return (
    current.length === options.snapshot.length &&
    current.every((generation, index) => generation === options.snapshot[index])
  );
}

export function bumpTagGenerations(
  state: TagGenerationState,
  tags: readonly string[],
  options: { epochScale?: number; maxTracked?: number } = {},
): TagGenerationState {
  const epochScale = options.epochScale ?? TAG_GENERATION_EPOCH_SCALE,
    maxTracked = options.maxTracked ?? MAX_TAG_GENERATIONS;
  let counts = new Map(state.counts),
    { epoch } = state;
  for (const tag of new Set(tags)) {
    const count = counts.get(tag) ?? 0;
    if (count + 1 >= epochScale || (count === 0 && counts.size >= maxTracked)) {
      epoch += 1;
      counts = new Map([[tag, 1]]);
    } else {
      counts.set(tag, count + 1);
    }
  }
  return { counts, epoch };
}

export function assertTagGenerations(tags: readonly string[], snapshot: readonly number[]): void {
  const message = "page cache tagGenerations must hold one non-negative integer generation per tag";
  if (!Array.isArray(snapshot) || snapshot.length !== tags.length) {
    throw new Error(message);
  }
  for (const generation of snapshot) {
    if (typeof generation !== "number") {
      throw new TypeError(message);
    }
    if (!Number.isInteger(generation) || generation < 0) {
      throw new Error(message);
    }
  }
}

export function tagGenerationEpochOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}
