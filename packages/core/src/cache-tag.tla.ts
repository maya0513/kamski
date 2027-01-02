import {
  defineCacheTag,
  resolveCacheTagTargets,
  type CacheInvalidationTarget,
} from "./cache-tag.ts";

const plainTag = defineCacheTag("plain");
const userTag = defineCacheTag("user:{id}");
const postTag = defineCacheTag("post:{id}/comments");

type TargetKind = "plain" | "post1" | "user1" | "user2";

const TARGETS: Record<TargetKind, CacheInvalidationTarget> = {
  plain: plainTag,
  post1: postTag.for({ id: 1 }),
  user1: userTag.for({ id: 1 }),
  user2: userTag.for({ id: 2 }),
};

const EXPECTED: Record<TargetKind, string> = {
  plain: "plain",
  post1: "post:1/comments",
  user1: "user:1",
  user2: "user:2",
};

const MAX_ADDED = 4;

let added: TargetKind[] = [];
let resolved: string[] = [];

export const addTarget = (target: TargetKind): void => {
  if (added.length >= MAX_ADDED) {
    return;
  }
  added = [...added, target];
  resolved = resolveCacheTagTargets(
    "model invalidates",
    added.map((kind) => TARGETS[kind]),
  );
};

const expectedTags = (): string[] => {
  const tags: string[] = [];
  for (const kind of added) {
    if (!tags.includes(EXPECTED[kind])) {
      tags.push(EXPECTED[kind]);
    }
  }
  return tags;
};

export const resolvedTagsAreUnique = (): boolean =>
  resolved.every((tag, index) => resolved.indexOf(tag) === index);

export const resolvedTagsMatchFirstOccurrences = (): boolean => {
  const expected = expectedTags();
  return (
    resolved.length === expected.length && resolved.every((tag, index) => tag === expected[index])
  );
};

export const resolvedTagsBounded = (): boolean =>
  resolved.length <= MAX_ADDED && resolved.length <= added.length;

/** @always */
export const resolvedTagsNeverShrink = (before: { resolved: string[] }): boolean =>
  resolved.length >= before.resolved.length;
