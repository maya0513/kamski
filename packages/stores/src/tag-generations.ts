export const MAX_TAG_GENERATIONS = 4096;

export const TAG_GENERATION_EPOCH_SCALE = 2 ** 32;

export function tagGenerationEpochOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

export function tagGenerationCountOf(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

export function tagGenerationValue(
  epoch: number,
  count: number,
  epochScale: number = TAG_GENERATION_EPOCH_SCALE,
): number {
  return epoch * epochScale + count;
}

export interface TagGenerationState {
  counts: ReadonlyMap<string, number>;
  epoch: number;
}

export function initialTagGenerationState(): TagGenerationState {
  return { counts: new Map(), epoch: 0 };
}

export function tagGenerationOf(
  state: TagGenerationState,
  tag: string,
  epochScale: number = TAG_GENERATION_EPOCH_SCALE,
): number {
  return tagGenerationValue(state.epoch, state.counts.get(tag) ?? 0, epochScale);
}

export function tagGenerationsOf(
  state: TagGenerationState,
  tags: readonly string[],
  epochScale: number = TAG_GENERATION_EPOCH_SCALE,
): number[] {
  return tags.map((tag) => tagGenerationOf(state, tag, epochScale));
}

export function tagGenerationsMatch(
  state: TagGenerationState,
  args: {
    epochScale?: number;
    snapshot: readonly number[];
    tags: readonly string[];
  },
): boolean {
  const epochScale = args.epochScale ?? TAG_GENERATION_EPOCH_SCALE;
  return args.tags.every(
    (tag, index) => tagGenerationOf(state, tag, epochScale) === args.snapshot[index],
  );
}

export function bumpTagGenerations(
  state: TagGenerationState,
  tags: readonly string[],
  limits?: { epochScale?: number; maxTracked?: number },
): TagGenerationState {
  const maxTracked = limits?.maxTracked ?? MAX_TAG_GENERATIONS,
    epochScale = limits?.epochScale ?? TAG_GENERATION_EPOCH_SCALE;
  let { epoch } = state;
  const counts = new Map(state.counts);
  for (const tag of tags.length <= 1 ? tags : new Set(tags)) {
    const current = counts.get(tag);
    if (
      (current === undefined && counts.size >= maxTracked) ||
      (current !== undefined && current + 1 >= epochScale)
    ) {
      epoch += 1;
      counts.clear();
      counts.set(tag, 1);
    } else {
      counts.set(tag, (current ?? 0) + 1);
    }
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
