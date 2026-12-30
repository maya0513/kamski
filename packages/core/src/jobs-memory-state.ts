import { settleJobDedupe, settleScheduledOccurrence } from "./job-claim.ts";
import type { JobDedupeRecord } from "./job-dedupe.ts";
import { settleInProcessOccurrence } from "./job-occurrence.ts";
import { isJobPayloadError } from "./job-payload.ts";
import {
  jobFailureTransition,
  nextRunnableJobIndex,
  type DeadLetter,
  type PendingJob,
} from "./job-transitions.ts";
import type { AnyJobsDeclaration } from "./jobs.ts";

export interface MemoryState<Ctx> {
  concurrency: number;
  ctx(): Promise<Ctx> | Ctx;
  deadLetterRetainMs: number;
  dedupe: Map<string, JobDedupeRecord>;
  drainWaiters: (() => void)[];
  jobs: AnyJobsDeclaration;
  letters: { expiresAt: number; letter: DeadLetter }[];
  maxPending: number;
  occurrenceOwner: object;
  onError: ((error: unknown, job: { name: string }) => void) | null;
  pending: PendingJob[];
  running: number;
  wakeTimer: ReturnType<typeof setTimeout> | null;
}

export function pruneLetters<Ctx>(state: MemoryState<Ctx>): void {
  const now = Date.now();
  for (let index = state.letters.length - 1; index >= 0; index -= 1) {
    if ((state.letters[index] as { expiresAt: number }).expiresAt <= now) {
      state.letters.splice(index, 1);
    }
  }
}

export function checkDrain<Ctx>(state: MemoryState<Ctx>): void {
  if (state.pending.length === 0 && state.running === 0) {
    for (const resolve of state.drainWaiters.splice(0)) {
      resolve();
    }
  }
}

export function scheduleWake<Ctx>(state: MemoryState<Ctx>): void {
  if (state.wakeTimer !== null) {
    clearTimeout(state.wakeTimer);
    state.wakeTimer = null;
  }
  if (state.pending.length === 0) {
    return;
  }
  const next = Math.min(...state.pending.map((job) => job.runAt));
  const delay = Math.min(Math.max(0, next - Date.now()), 2_147_483_647);
  state.wakeTimer = setTimeout(() => {
    state.wakeTimer = null;
    pump(state);
  }, delay);
  state.wakeTimer.unref();
}

export function pump<Ctx>(state: MemoryState<Ctx>): void {
  while (state.running < state.concurrency) {
    const index = nextRunnableJobIndex(state.pending, Date.now());
    if (index === -1) {
      break;
    }
    const [job] = state.pending.splice(index, 1) as [PendingJob];
    state.running += 1;
    void runJob(state, job);
  }
  scheduleWake(state);
}

export function report<Ctx>(state: MemoryState<Ctx>, error: unknown, name: string): boolean {
  try {
    state.onError?.(error, { name });
    return true;
  } catch {
    return false;
  }
}

export async function settle<Ctx>(
  state: MemoryState<Ctx>,
  job: PendingJob,
  outcome: "completed" | "dead",
): Promise<void> {
  const { jobs } = state;
  if (job.dedupeStoreKey !== null) {
    if (jobs.dedupeStore === null) {
      const entry = state.dedupe.get(job.dedupeStoreKey);
      if (entry !== undefined && entry.id === job.id) {
        if (outcome === "dead") {
          state.dedupe.delete(job.dedupeStoreKey);
        } else {
          const policy = jobs.idempotency(job.name);
          entry.expiresAt =
            Date.now() + (policy as { retainCompletedMs: number }).retainCompletedMs;
        }
      }
    } else {
      await settleJobDedupe({
        dedupeStoreKey: job.dedupeStoreKey,
        id: job.id,
        jobs,
        name: job.name,
        outcome,
        store: jobs.dedupeStore,
      }).catch(() => {});
    }
  }
  if (job.scheduleId !== null) {
    if (jobs.dedupeStore === null) {
      settleInProcessOccurrence(state.occurrenceOwner, job.scheduleId, job.id, outcome);
    } else {
      await settleScheduledOccurrence({
        jobName: job.name,
        jobs,
        occurrenceId: job.id,
        outcome,
        scheduleId: job.scheduleId,
      }).catch(() => {});
    }
  }
}

export async function runJob<Ctx>(state: MemoryState<Ctx>, job: PendingJob): Promise<void> {
  const { jobs } = state;
  try {
    const ctx = await state.ctx();
    await jobs.run(ctx as never, job.name, job.payload, {
      attempt: job.attempt,
      id: job.id,
      idempotencyKey: job.idempotencyKey,
      registerAfter: job.registerAfter,
      traceparent: job.traceparent,
      scheduleId: job.scheduleId,
      scheduledAt: job.scheduledTime === null ? null : new Date(job.scheduledTime),
    });
    await settle(state, job, "completed");
  } catch (error) {
    const transition = isJobPayloadError(error)
      ? jobFailureTransition(job, {
          errorName: error.name,
          maxAttempts: job.attempt,
          now: Date.now(),
          retryDelayMs: 0,
        })
      : jobFailureTransition(job, {
          errorName: error instanceof Error ? error.name : "UnknownError",
          maxAttempts: jobs.maxAttempts(job.name),
          now: Date.now(),
          retryDelayMs: jobs.retryDelayMs(job.name),
        });
    if (transition.kind === "retry") {
      state.pending.push(transition.job);
    } else {
      pruneLetters(state);
      state.letters.push({
        expiresAt: Date.now() + state.deadLetterRetainMs,
        letter: transition.letter,
      });
      const timer = setTimeout(() => {
        pruneLetters(state);
      }, state.deadLetterRetainMs);
      timer.unref();
      report(state, error, job.name);
      await settle(state, job, "dead");
    }
  } finally {
    state.running -= 1;
    pump(state);
    checkDrain(state);
  }
}
