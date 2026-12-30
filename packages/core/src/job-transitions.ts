export interface DeadLetter {
  attempts: number;
  deadAt: string;
  errorName: string;
  id: string;
  idempotencyKey: string | null;
  name: string;
  payload: unknown;
  scheduleId: string | null;
  scheduledAt: string | null;
}

import type { AfterRegistration } from "./request-scope.ts";

export interface PendingJob {
  attempt: number;
  dedupeStoreKey: string | null;
  id: string;
  idempotencyKey: string | null;
  name: string;
  payload: unknown;
  registerAfter?: AfterRegistration | undefined;
  traceparent?: string | undefined;
  runAt: number;
  scheduleId: string | null;
  scheduledTime: number | null;
}

export type JobFailureTransition =
  | { job: PendingJob; kind: "retry" }
  | { kind: "dead"; letter: DeadLetter };

export function jobFailureTransition(
  job: PendingJob,
  outcome: { errorName: string; maxAttempts: number; now: number; retryDelayMs: number },
): JobFailureTransition {
  if (job.attempt < outcome.maxAttempts) {
    return {
      job: {
        ...job,
        attempt: job.attempt + 1,
        runAt: outcome.now + outcome.retryDelayMs * 2 ** (job.attempt - 1),
      },
      kind: "retry",
    };
  }
  return {
    kind: "dead",
    letter: {
      attempts: job.attempt,
      deadAt: new Date(outcome.now).toISOString(),
      errorName: outcome.errorName,
      id: job.id,
      idempotencyKey: job.idempotencyKey,
      name: job.name,
      payload: job.payload,
      scheduleId: job.scheduleId,
      scheduledAt: job.scheduledTime === null ? null : new Date(job.scheduledTime).toISOString(),
    },
  };
}

export function nextRunnableJobIndex(pending: readonly PendingJob[], now: number): number {
  return pending.findIndex((job) => job.runAt <= now);
}

export function jobQueueAccepts(pendingCount: number, maxPending: number): boolean {
  return pendingCount < maxPending;
}
