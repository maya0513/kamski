import {
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
  type PendingJob,
} from "../packages/core/src/job-transitions.ts";

const MAX_PENDING = 2;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY = 1;
const ENQUEUE_CAP = 3;
const ENQUEUE_NOW_CAP = 3;
const NOW_CAP = 12;

let pending: PendingJob[] = [];
let deadCount = 0;
let doneCount = 0;
let enqueuedCount = 0;
let now = 0;
let lastDeadAttempts = 0;

export const enqueue = (): void => {
  if (now > ENQUEUE_NOW_CAP || enqueuedCount >= ENQUEUE_CAP) {
    return;
  }
  if (!jobQueueAccepts(pending.length, MAX_PENDING)) {
    return;
  }
  pending = [
    ...pending,
    { attempt: 1, id: `${enqueuedCount}`, name: "j", payload: null, runAt: now },
  ];
  enqueuedCount += 1;
};

/** @fair */
export const run = (outcome: "fail" | "succeed"): void => {
  const index = nextRunnableJobIndex(pending, now);
  if (index === -1) {
    return;
  }
  const job = pending[index]!;
  const rest = pending.filter((_job, jobIndex) => jobIndex !== index);
  if (outcome === "succeed") {
    pending = rest;
    doneCount += 1;
    return;
  }
  const transition = jobFailureTransition(job, {
    errorName: "Error",
    maxAttempts: MAX_ATTEMPTS,
    now,
    retryDelayMs: RETRY_DELAY,
  });
  if (transition.kind === "retry") {
    pending = [...rest, transition.job];
  } else {
    pending = rest;
    deadCount += 1;
    lastDeadAttempts = transition.letter.attempts;
  }
};

/** @fair */
export const tick = (): void => {
  if (now >= NOW_CAP) {
    return;
  }
  if (pending.length === 0 && enqueuedCount >= ENQUEUE_CAP) {
    return;
  }
  if (pending.length > 0 && nextRunnableJobIndex(pending, now) !== -1) {
    return;
  }
  now += 1;
};

export const noJobIsLost = (): boolean => enqueuedCount === pending.length + deadCount + doneCount;

export const pendingBounded = (): boolean => pending.length <= MAX_PENDING;

export const attemptsBounded = (): boolean =>
  pending.every((job) => job.attempt >= 1 && job.attempt <= MAX_ATTEMPTS);

export const deadLettersExhaustedAttempts = (): boolean =>
  lastDeadAttempts === 0 || lastDeadAttempts === MAX_ATTEMPTS;

export const pendingIdsUnique = (): boolean =>
  pending.every((job, index) => pending.findIndex((other) => other.id === job.id) === index);

/** @eventuallyAlways */
export const eventuallyDrained = (): boolean => pending.length === 0;
