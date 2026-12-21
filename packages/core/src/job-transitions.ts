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

export interface PendingJob {
  attempt: number;
  dedupeStoreKey: string | null;
  id: string;
  idempotencyKey: string | null;
  name: string;
  payload: unknown;
  runAt: number;
  scheduleId: string | null;
  scheduledTime: number | null;
}

export type JobFailureTransition =
  | { job: PendingJob; kind: "retry" }
  | { kind: "dead"; letter: DeadLetter };

export function deadLetterOf(job: PendingJob, errorName: string, now: number): DeadLetter {
  return {
    attempts: job.attempt,
    deadAt: new Date(now).toISOString(),
    errorName,
    id: job.id,
    idempotencyKey: job.idempotencyKey,
    name: job.name,
    payload: job.payload,
    scheduleId: job.scheduleId,
    scheduledAt: job.scheduledTime === null ? null : new Date(job.scheduledTime).toISOString(),
  };
}

export function jobFailureTransition(
  job: PendingJob,
  outcome: { errorName: string; maxAttempts: number; now: number; retryDelayMs: number },
): JobFailureTransition {
  if (job.attempt < outcome.maxAttempts) {
    const delay = Math.min(outcome.retryDelayMs * 2 ** (job.attempt - 1), 2_147_483_647);
    return { job: { ...job, attempt: job.attempt + 1, runAt: outcome.now + delay }, kind: "retry" };
  }
  return { kind: "dead", letter: deadLetterOf(job, outcome.errorName, outcome.now) };
}

export function nextRunnableJobIndex(pending: readonly PendingJob[], now: number): number {
  return pending.findIndex((job) => job.runAt <= now);
}

export function jobQueueAccepts(pendingCount: number, maxPending: number): boolean {
  return pendingCount < maxPending;
}
