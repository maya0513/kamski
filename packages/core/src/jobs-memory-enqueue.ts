import { claimScheduledOccurrence, releaseScheduledClaims } from "./job-claim.ts";
import { dedupeFingerprint, dedupeStoreKey, type JobIdempotencyPolicy } from "./job-dedupe.ts";
import {
  claimInProcessOccurrence,
  releaseInProcessOccurrence,
  settleInProcessOccurrence,
} from "./job-occurrence.ts";
import {
  assertIdempotencyKeyPresence,
  duplicateEnqueueResult,
  type EnqueueResult,
  type OccurrenceEnqueueRequest,
  type OccurrenceEnqueueResult,
} from "./job-queue.ts";
import { jobQueueAccepts } from "./job-transitions.ts";
import type { AfterRegistration } from "./request-scope.ts";
import { pump, type MemoryState } from "./jobs-memory-state.ts";

interface EnqueueJobArgs {
  delayMs: number;
  id: string;
  idempotencyKey: string | null;
  name: string;
  payload: unknown;
  registerAfter?: AfterRegistration | undefined;
  scheduleId: string | null;
  traceparent?: string | undefined;
  scheduledTime: number | null;
}

function assertAccepts<Ctx>(state: MemoryState<Ctx>): void {
  if (!jobQueueAccepts(state.pending.length, state.maxPending)) {
    throw new Error(`the memory job queue is full: ${state.maxPending} jobs are already pending`);
  }
}

async function claimDedupe<Ctx>(
  state: MemoryState<Ctx>,
  args: EnqueueJobArgs,
  policy: JobIdempotencyPolicy,
  storeKey: string,
  fingerprint: string,
  now: number,
): Promise<EnqueueResult | null> {
  const { jobs } = state;
  if (jobs.dedupeStore === null) {
    const existing = state.dedupe.get(storeKey);
    if (existing !== undefined && existing.expiresAt > now) {
      return duplicateEnqueueResult(
        args.name,
        policy,
        existing,
        fingerprint,
        args.idempotencyKey as string,
      );
    }
    assertAccepts(state);
    state.dedupe.set(storeKey, {
      expiresAt: now + policy.retainPendingMs,
      fingerprint,
      id: args.id,
    });
    return null;
  }
  const existing = await jobs.dedupeStore.peek(storeKey, now);
  if (existing !== null) {
    return duplicateEnqueueResult(
      args.name,
      policy,
      existing,
      fingerprint,
      args.idempotencyKey as string,
    );
  }
  assertAccepts(state);
  const claimed = await jobs.dedupeStore.claim(
    storeKey,
    { expiresAt: now + policy.retainPendingMs, fingerprint, id: args.id },
    now,
  );
  return claimed.kind === "duplicate"
    ? duplicateEnqueueResult(
        args.name,
        policy,
        claimed.record,
        fingerprint,
        args.idempotencyKey as string,
      )
    : null;
}

export async function enqueueJob<Ctx>(
  state: MemoryState<Ctx>,
  args: EnqueueJobArgs,
): Promise<EnqueueResult> {
  const { jobs } = state;
  const policy = jobs.idempotency(args.name);
  assertIdempotencyKeyPresence(args.name, policy, args.idempotencyKey);
  const prepared = jobs.preparePayload(args.name, args.payload);
  const now = Date.now();
  let storeKey: string | null = null;
  if (policy !== null && args.idempotencyKey !== null) {
    storeKey = dedupeStoreKey(policy, args.name, args.idempotencyKey);
    const fingerprint = dedupeFingerprint(policy, args.name, prepared.canonical);
    const duplicate = await claimDedupe(state, args, policy, storeKey, fingerprint, now);
    if (duplicate !== null) {
      return duplicate;
    }
  } else {
    assertAccepts(state);
  }
  state.pending.push({
    attempt: 1,
    dedupeStoreKey: storeKey,
    id: args.id,
    idempotencyKey: args.idempotencyKey,
    name: args.name,
    payload: prepared.payload,
    registerAfter: args.registerAfter,
    traceparent: args.traceparent,
    runAt: now + args.delayMs,
    scheduleId: args.scheduleId,
    scheduledTime: args.scheduledTime,
  });
  pump(state);
  return { effectiveDelayMs: args.delayMs, id: args.id, kind: "enqueued" };
}

type OccurrenceClaim =
  | { kind: "duplicate" | "skipped-overlap" }
  | {
      kind: "claimed";
      releaseAll(): Promise<void>;
      settleDuplicate(): Promise<void>;
    };

async function claimOccurrence<Ctx>(
  state: MemoryState<Ctx>,
  request: OccurrenceEnqueueRequest,
): Promise<OccurrenceClaim> {
  const { jobs } = state;
  const { schedule } = request;
  if (jobs.dedupeStore === null) {
    const claimed = claimInProcessOccurrence(state.occurrenceOwner, schedule, request.occurrenceId);
    if (claimed !== "claimed") {
      return { kind: claimed };
    }
    return {
      kind: "claimed",
      releaseAll: async (): Promise<void> => {
        releaseInProcessOccurrence(state.occurrenceOwner, schedule.id, request.occurrenceId);
      },
      settleDuplicate: async (): Promise<void> => {
        settleInProcessOccurrence(
          state.occurrenceOwner,
          schedule.id,
          request.occurrenceId,
          "completed",
        );
      },
    };
  }
  const claim = await claimScheduledOccurrence({
    dedupeOccurrence: true,
    jobName: request.job,
    jobs,
    occurrenceId: request.occurrenceId,
    overlap: schedule.overlap,
    scheduleId: schedule.id,
  });
  if (claim.kind !== "claimed") {
    return { kind: claim.kind };
  }
  return {
    kind: "claimed",
    releaseAll: (): Promise<void> =>
      releaseScheduledClaims(jobs, { ...claim, occurrenceId: request.occurrenceId }).catch(
        () => {},
      ),
    settleDuplicate: (): Promise<void> =>
      releaseScheduledClaims(jobs, {
        activeKey: claim.activeKey,
        occurrenceId: request.occurrenceId,
        occurrenceKey: null,
      }).catch(() => {}),
  };
}

export async function enqueueOccurrence<Ctx>(
  state: MemoryState<Ctx>,
  request: OccurrenceEnqueueRequest,
): Promise<OccurrenceEnqueueResult> {
  const claim = await claimOccurrence(state, request);
  if (claim.kind !== "claimed") {
    return { kind: claim.kind };
  }
  try {
    const enqueued = await enqueueJob(state, {
      delayMs: 0,
      id: request.occurrenceId,
      idempotencyKey: request.idempotencyKey,
      name: request.job,
      payload: request.payload,
      registerAfter: request.registerAfter,
      traceparent: request.traceparent,
      scheduleId: request.schedule.id,
      scheduledTime: request.scheduledAt.getTime(),
    });
    if (enqueued.kind === "duplicate") {
      await claim.settleDuplicate();
      return { kind: "duplicate" };
    }
  } catch (error) {
    await claim.releaseAll();
    throw error;
  }
  return { kind: "enqueued" };
}
