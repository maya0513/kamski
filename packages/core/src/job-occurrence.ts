import {
  claimScheduledOccurrence,
  releaseScheduledClaims,
  settleScheduledOccurrence,
} from "./job-claim.ts";
import {
  ENQUEUE_OCCURRENCE,
  occurrenceEnqueueOf,
  type JobProducer,
  type JobQueue,
  type OccurrenceEnqueueRequest,
} from "./job-queue.ts";
import { scheduledOccurrenceId, type AnyResolvedJobSchedule } from "./job-schedule.ts";
import type { AnyJobsDeclaration } from "./jobs.ts";
import { isRecord } from "./record.ts";

export type ScheduledOccurrenceResult =
  | { kind: "duplicate"; occurrenceId: string; scheduleId: string; scheduledAt: Date }
  | { kind: "enqueued"; occurrenceId: string; scheduleId: string; scheduledAt: Date }
  | { kind: "ran"; occurrenceId: string; scheduleId: string; scheduledAt: Date }
  | { kind: "skipped-overlap"; occurrenceId: string; scheduleId: string; scheduledAt: Date };

interface DirectState {
  completed: string[];
  completedSet: Set<string>;
  runningOccurrences: Set<string>;
  runningSchedules: Set<string>;
}

const directStates = new WeakMap<object, DirectState>();
const MAX_COMPLETED_OCCURRENCES = 4096;

function directStateOf(jobs: object): DirectState {
  let state = directStates.get(jobs);
  if (state === undefined) {
    state = {
      completed: [],
      completedSet: new Set(),
      runningOccurrences: new Set(),
      runningSchedules: new Set(),
    };
    directStates.set(jobs, state);
  }
  return state;
}

function queueOf<Payloads extends Record<string, unknown>>(
  ctx: unknown,
  declared: JobProducer<Payloads> | JobQueue<Payloads> | null | undefined,
): JobProducer<Payloads> | JobQueue<Payloads> | null {
  if (declared !== undefined && declared !== null) {
    return declared;
  }
  if (isRecord(ctx)) {
    const queue: unknown = ctx.jobQueue;
    if (isRecord(queue) && typeof queue.enqueue === "function") {
      return queue as unknown as JobProducer<Payloads> | JobQueue<Payloads>;
    }
  }
  return null;
}

export async function fireScheduledOccurrence<Ctx, Payloads extends Record<string, unknown>>(args: {
  ctx: Ctx;
  jobs: AnyJobsDeclaration<Ctx>;
  queue?: JobProducer<Payloads> | JobQueue<Payloads> | null;
  schedule: AnyResolvedJobSchedule;
  scheduledAt: Date;
}): Promise<ScheduledOccurrenceResult> {
  const { jobs, schedule } = args,
    scheduledTime = args.scheduledAt.getTime(),
    occurrenceId = scheduledOccurrenceId(schedule.id, scheduledTime),
    base = { occurrenceId, scheduleId: schedule.id, scheduledAt: args.scheduledAt },
    idempotent = jobs.idempotency(schedule.job) !== null,
    idempotencyKey = idempotent ? occurrenceId : null;
  if (schedule.delivery === "direct") {
    const state = directStateOf(jobs);
    if (state.completedSet.has(occurrenceId) || state.runningOccurrences.has(occurrenceId)) {
      return { ...base, kind: "duplicate" };
    }
    if (schedule.overlap === "skip" && state.runningSchedules.has(schedule.id)) {
      return { ...base, kind: "skipped-overlap" };
    }
    const claimed = await claimScheduledOccurrence({
      dedupeOccurrence: true,
      jobName: schedule.job,
      jobs,
      occurrenceId,
      overlap: schedule.overlap,
      scheduleId: schedule.id,
    });
    if (claimed.kind !== "claimed") {
      return { ...base, kind: claimed.kind };
    }
    state.runningOccurrences.add(occurrenceId);
    state.runningSchedules.add(schedule.id);
    try {
      await jobs.run(args.ctx, schedule.job, schedule.payload, {
        id: occurrenceId,
        idempotencyKey,
        scheduleId: schedule.id,
        scheduledAt: args.scheduledAt,
      });
    } catch (error) {
      await settleScheduledOccurrence({
        jobName: schedule.job,
        jobs,
        occurrenceId,
        outcome: "dead",
        scheduleId: schedule.id,
      }).catch(() => {});
      throw error;
    } finally {
      state.runningOccurrences.delete(occurrenceId);
      state.runningSchedules.delete(schedule.id);
    }
    state.completed.push(occurrenceId);
    state.completedSet.add(occurrenceId);
    if (state.completed.length > MAX_COMPLETED_OCCURRENCES) {
      const evicted = state.completed.shift() as string;
      state.completedSet.delete(evicted);
    }
    await settleScheduledOccurrence({
      jobName: schedule.job,
      jobs,
      occurrenceId,
      outcome: "completed",
      scheduleId: schedule.id,
    });
    return { ...base, kind: "ran" };
  }
  const queue = queueOf(args.ctx, args.queue);
  if (queue === null) {
    throw new Error(
      `scheduled job "${schedule.job}" declares delivery "enqueue" but the ctx has no jobQueue: the framework fills ctx.jobQueue from the defineJobs queue declaration in the generated entry, so declare jobs in defineServer({ jobs }) or pass the queue to fireScheduledOccurrence`,
    );
  }
  const claimed = await claimScheduledOccurrence({
    dedupeOccurrence: !idempotent,
    jobName: schedule.job,
    jobs,
    occurrenceId,
    overlap: schedule.overlap,
    scheduleId: schedule.id,
  });
  if (claimed.kind !== "claimed") {
    return { ...base, kind: claimed.kind };
  }
  try {
    const request: OccurrenceEnqueueRequest = {
        idempotencyKey,
        name: schedule.job,
        occurrenceId,
        overlap: schedule.overlap,
        payload: schedule.payload,
        scheduleId: schedule.id,
        scheduledTime,
      },
      named: unknown = (queue as { enqueueOccurrence?: unknown }).enqueueOccurrence,
      plainEnqueue = async (): Promise<"duplicate" | "enqueued"> => {
        const result = await queue.enqueue(schedule.job as never, schedule.payload as never, {
          id: occurrenceId,
          ...(idempotencyKey === null ? {} : { idempotencyKey }),
        });
        return result.kind;
      };
    const kind = await (async (): Promise<"duplicate" | "enqueued" | "skipped-overlap"> => {
      if (typeof named === "function") {
        const result = await (named as JobProducer["enqueueOccurrence"] & object).call(
          queue,
          request,
        );
        return result.kind;
      }
      if (named === null) {
        return plainEnqueue();
      }
      const occurrenceQueue = occurrenceEnqueueOf(queue);
      if (occurrenceQueue === null) {
        return plainEnqueue();
      }
      const result = await occurrenceQueue[ENQUEUE_OCCURRENCE](request);
      return result.kind;
    })();
    if (kind !== "enqueued") {
      await releaseScheduledClaims(jobs, claimed.claims);
      return { ...base, kind };
    }
    return { ...base, kind: "enqueued" };
  } catch (error) {
    await releaseScheduledClaims(jobs as AnyJobsDeclaration<never>, claimed.claims).catch(() => {});
    throw error;
  }
}
