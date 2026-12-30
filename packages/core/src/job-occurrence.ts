import { cloudflareCronExpressions, cronTriggerFires } from "./cron.ts";
import {
  claimScheduledOccurrence,
  releaseScheduledClaims,
  settleScheduledOccurrence,
} from "./job-claim.ts";
import { occurrenceEnqueueOf, withEnqueueTrace, type JobQueue } from "./job-queue.ts";
import { scheduledOccurrenceId, type ResolvedJobSchedule } from "./job-schedule.ts";
import { assertJobsDeclaration, type AnyJobsDeclaration } from "./jobs.ts";
import type { AfterRegistration } from "./request-scope.ts";

export interface ScheduledOccurrence {
  occurrenceId: string;
  schedule: ResolvedJobSchedule;
  scheduledAt: Date;
}

export interface ScheduledOccurrenceResult {
  kind: "duplicate" | "enqueued" | "ran" | "skipped-overlap";
  occurrenceId: string;
  scheduleId: string;
  scheduledAt: Date;
}

const COMPLETED_OCCURRENCE_LIMIT = 4096;

interface OccurrenceRegistry {
  active: Map<string, string>;
  occurrences: Map<string, "claimed" | "completed">;
}

const registries = new WeakMap<object, OccurrenceRegistry>();

function registryOf(owner: object): OccurrenceRegistry {
  let registry = registries.get(owner);
  if (registry === undefined) {
    registry = { active: new Map(), occurrences: new Map() };
    registries.set(owner, registry);
  }
  return registry;
}

export function claimInProcessOccurrence(
  owner: object,
  schedule: ResolvedJobSchedule,
  occurrenceId: string,
): "claimed" | "duplicate" | "skipped-overlap" {
  const registry = registryOf(owner);
  if (registry.occurrences.has(occurrenceId)) {
    return "duplicate";
  }
  if (schedule.overlap === "skip" && registry.active.has(schedule.id)) {
    return "skipped-overlap";
  }
  registry.occurrences.set(occurrenceId, "claimed");
  if (schedule.overlap === "skip") {
    registry.active.set(schedule.id, occurrenceId);
  }
  return "claimed";
}

export function settleInProcessOccurrence(
  owner: object,
  scheduleId: string,
  occurrenceId: string,
  outcome: "completed" | "dead",
): void {
  const registry = registryOf(owner);
  if (registry.active.get(scheduleId) === occurrenceId) {
    registry.active.delete(scheduleId);
  }
  if (outcome === "dead") {
    registry.occurrences.delete(occurrenceId);
    return;
  }
  registry.occurrences.delete(occurrenceId);
  registry.occurrences.set(occurrenceId, "completed");
  let completed = 0;
  for (const state of registry.occurrences.values()) {
    if (state === "completed") {
      completed += 1;
    }
  }
  for (const [id, state] of registry.occurrences) {
    if (completed <= COMPLETED_OCCURRENCE_LIMIT) {
      break;
    }
    if (state === "completed") {
      registry.occurrences.delete(id);
      completed -= 1;
    }
  }
}

export function releaseInProcessActive(
  owner: object,
  scheduleId: string,
  occurrenceId: string,
): void {
  const registry = registryOf(owner);
  if (registry.active.get(scheduleId) === occurrenceId) {
    registry.active.delete(scheduleId);
  }
}

export function releaseInProcessOccurrence(
  owner: object,
  scheduleId: string,
  occurrenceId: string,
): void {
  settleInProcessOccurrence(owner, scheduleId, occurrenceId, "dead");
}

async function releaseQuietly(action: () => Promise<void>): Promise<boolean> {
  try {
    await action();
    return true;
  } catch {
    return false;
  }
}

interface FireContext {
  ctx: unknown;
  registerAfter?: AfterRegistration | undefined;
  jobs: AnyJobsDeclaration;
  occurrenceId: string;
  policy: ReturnType<AnyJobsDeclaration["idempotency"]>;
  result(kind: ScheduledOccurrenceResult["kind"]): ScheduledOccurrenceResult;
  schedule: ResolvedJobSchedule;
  scheduledAt: Date;
}

async function runDirect(fire: FireContext): Promise<void> {
  await fire.jobs.run(fire.ctx as never, fire.schedule.job, fire.schedule.payload, {
    id: fire.occurrenceId,
    idempotencyKey: fire.policy === null ? null : fire.occurrenceId,
    registerAfter: fire.registerAfter,
    scheduleId: fire.schedule.id,
    scheduledAt: fire.scheduledAt,
  });
}

async function fireDirect(fire: FireContext): Promise<ScheduledOccurrenceResult> {
  const { jobs, occurrenceId, schedule } = fire;
  if (jobs.dedupeStore !== null) {
    const claim = await claimScheduledOccurrence({
      dedupeOccurrence: true,
      jobName: schedule.job,
      jobs,
      occurrenceId,
      overlap: schedule.overlap,
      scheduleId: schedule.id,
    });
    if (claim.kind !== "claimed") {
      return fire.result(claim.kind);
    }
    try {
      await runDirect(fire);
    } catch (error) {
      await releaseQuietly(() => releaseScheduledClaims(jobs, { ...claim, occurrenceId }));
      throw error;
    }
    await settleScheduledOccurrence({
      jobName: schedule.job,
      jobs,
      occurrenceId,
      outcome: "completed",
      scheduleId: schedule.id,
    });
    return fire.result("ran");
  }
  const claimed = claimInProcessOccurrence(jobs, schedule, occurrenceId);
  if (claimed !== "claimed") {
    return fire.result(claimed);
  }
  try {
    await runDirect(fire);
  } catch (error) {
    releaseInProcessOccurrence(jobs, schedule.id, occurrenceId);
    throw error;
  }
  settleInProcessOccurrence(jobs, schedule.id, occurrenceId, "completed");
  return fire.result("ran");
}

async function plainEnqueue(
  fire: FireContext,
  queue: JobQueue,
): Promise<ScheduledOccurrenceResult> {
  const { jobs, occurrenceId, policy, schedule } = fire;
  const enqueue = async (): Promise<"duplicate" | "enqueued"> => {
    const enqueued = await queue.enqueue(
      schedule.job,
      schedule.payload,
      withEnqueueTrace(
        {
          id: occurrenceId,
          ...(policy === null ? {} : { idempotencyKey: occurrenceId }),
        },
        { registerAfter: fire.registerAfter },
      ),
    );
    return enqueued.kind;
  };
  if (jobs.dedupeStore !== null) {
    const claim = await claimScheduledOccurrence({
      dedupeOccurrence: true,
      jobName: schedule.job,
      jobs,
      occurrenceId,
      overlap: schedule.overlap,
      scheduleId: schedule.id,
    });
    if (claim.kind !== "claimed") {
      return fire.result(claim.kind);
    }
    try {
      if ((await enqueue()) === "duplicate") {
        await releaseQuietly(() =>
          releaseScheduledClaims(jobs, {
            activeKey: claim.activeKey,
            occurrenceId,
            occurrenceKey: null,
          }),
        );
        return fire.result("duplicate");
      }
    } catch (error) {
      await releaseQuietly(() => releaseScheduledClaims(jobs, { ...claim, occurrenceId }));
      throw error;
    }
    return fire.result("enqueued");
  }
  const claimed = claimInProcessOccurrence(jobs, schedule, occurrenceId);
  if (claimed !== "claimed") {
    return fire.result(claimed);
  }
  try {
    if ((await enqueue()) === "duplicate") {
      settleInProcessOccurrence(jobs, schedule.id, occurrenceId, "completed");
      return fire.result("duplicate");
    }
  } catch (error) {
    releaseInProcessOccurrence(jobs, schedule.id, occurrenceId);
    throw error;
  }
  releaseInProcessActive(jobs, schedule.id, occurrenceId);
  return fire.result("enqueued");
}

async function fireEnqueue(
  fire: FireContext,
  queueArg: JobQueue | undefined,
): Promise<ScheduledOccurrenceResult> {
  const { occurrenceId, policy, schedule, scheduledAt } = fire;
  const ctxQueue =
    typeof fire.ctx === "object" && fire.ctx !== null
      ? (fire.ctx as { jobQueue?: unknown }).jobQueue
      : undefined;
  const queue = queueArg ?? ctxQueue;
  if (
    typeof queue !== "object" ||
    queue === null ||
    typeof (queue as JobQueue).enqueue !== "function"
  ) {
    throw new Error(
      "ctx has no jobQueue: enqueue delivery needs the ctx.jobQueue contract field, attached by the job queue runtime",
    );
  }
  const hook = occurrenceEnqueueOf(queue);
  if (hook !== null) {
    const fired = await hook({
      idempotencyKey: policy === null ? null : occurrenceId,
      job: schedule.job,
      occurrenceId,
      payload: schedule.payload,
      registerAfter: fire.registerAfter,
      schedule,
      scheduledAt,
    });
    return fire.result(fired.kind);
  }
  return plainEnqueue(fire, queue as JobQueue);
}

export async function fireScheduledOccurrence(args: {
  ctx: unknown;
  jobs: AnyJobsDeclaration;
  queue?: JobQueue;
  registerAfter?: AfterRegistration | undefined;
  schedule: ResolvedJobSchedule;
  scheduledAt: Date;
}): Promise<ScheduledOccurrenceResult> {
  const jobs = assertJobsDeclaration(args.jobs, "fireScheduledOccurrence jobs");
  const { schedule, scheduledAt } = args;
  const occurrenceId = scheduledOccurrenceId(schedule.id, scheduledAt);
  const fire: FireContext = {
    ctx: args.ctx,
    registerAfter: args.registerAfter,
    jobs,
    occurrenceId,
    policy: jobs.idempotency(schedule.job),
    result: (kind) => ({ kind, occurrenceId, scheduleId: schedule.id, scheduledAt }),
    schedule,
    scheduledAt,
  };
  return schedule.delivery === "direct" ? fireDirect(fire) : fireEnqueue(fire, args.queue);
}

async function fireSequentially(args: {
  ctx: unknown;
  jobs: AnyJobsDeclaration;
  registerAfter?: AfterRegistration | undefined;
  scheduledAt: Date;
  schedules: readonly ResolvedJobSchedule[];
}): Promise<ScheduledOccurrenceResult[]> {
  const [schedule, ...rest] = args.schedules;
  if (schedule === undefined) {
    return [];
  }
  const first = await fireScheduledOccurrence({
    ctx: args.ctx,
    jobs: args.jobs,
    registerAfter: args.registerAfter,
    schedule,
    scheduledAt: args.scheduledAt,
  });
  return [first, ...(await fireSequentially({ ...args, schedules: rest }))];
}

export async function handleScheduled(args: {
  cron: string;
  ctx: unknown;
  jobs: AnyJobsDeclaration;
  registerAfter?: AfterRegistration | undefined;
  scheduledAt?: Date;
}): Promise<ScheduledOccurrenceResult[]> {
  const jobs = assertJobsDeclaration(args.jobs, "handleScheduled jobs");
  const scheduledAt = args.scheduledAt ?? new Date();
  const matching = jobs.schedules.filter((schedule) =>
    cloudflareCronExpressions(schedule.cron).includes(args.cron),
  );
  if (matching.length === 0) {
    throw new Error(
      `no declared schedule matches the cron trigger "${args.cron}": declared schedules are ${jobs.schedules.map((schedule) => schedule.cron).join(", ")}`,
    );
  }
  const ctx =
    typeof args.ctx === "function" ? await (args.ctx as () => Promise<unknown>)() : args.ctx;
  const firing = matching.filter((schedule) =>
    cronTriggerFires(schedule.cron, args.cron, scheduledAt),
  );
  return fireSequentially({
    ctx,
    jobs,
    registerAfter: args.registerAfter,
    scheduledAt,
    schedules: firing,
  });
}
