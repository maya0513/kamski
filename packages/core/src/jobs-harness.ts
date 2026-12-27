import { assertKnownKeys } from "./assert.ts";
import { assertCronExpression, cloudflareCronExpressions, cronTriggerFires } from "./cron.ts";
import { fireScheduledOccurrence, type ScheduledOccurrenceResult } from "./job-occurrence.ts";
import type { JobQueue, JobQueueCtx } from "./job-queue.ts";
import { attachJobQueueProducer, createJobQueueRuntime, narrowJobQueue } from "./job-runtime.ts";
import type { DeadLetter } from "./job-transitions.ts";
import { createMemoryJobQueue } from "./jobs-memory.ts";
import type { JobsDeclaration } from "./jobs.ts";
import { isRecord } from "./record.ts";

export interface JobsHarness<Ctx, Payloads extends Record<string, unknown>> {
  ctx: JobQueueCtx<Ctx, Payloads>;
  deadLetters(): readonly DeadLetter[];
  drain(): Promise<void>;
  fireCron(cron: string, scheduledAt?: Date): Promise<ScheduledOccurrenceResult[]>;
  fireSchedule(id: string, scheduledAt?: Date): Promise<ScheduledOccurrenceResult>;
  pendingCount(): number;
  queue: JobQueue<Payloads>;
}

export type JobsHarnessOptions<BaseCtx, JobsCtx, Payloads extends Record<string, unknown>> = {
  jobs: JobsDeclaration<JobsCtx, Payloads>;
} & ({ createCtx(): BaseCtx } | { ctx: BaseCtx }) &
  (
    | { concurrency?: number; maxPending?: number; queue?: "memory" }
    | { env?: unknown; queue: "declared"; runtime?: "node" | "workers" }
  );

type HarnessQueueChoice =
  | { concurrency: number | undefined; kind: "memory"; maxPending: number | undefined }
  | { env: unknown; kind: "declared"; runtime: "node" | "workers" };

function resolveQueueChoice(options: unknown, nodeTransport: string): HarnessQueueChoice {
  if (!isRecord(options)) {
    throw new TypeError(
      "createJobsHarness options must be an object declaring jobs and createCtx or ctx",
    );
  }
  assertKnownKeys({
    allowed: ["concurrency", "createCtx", "ctx", "env", "jobs", "maxPending", "queue", "runtime"],
    value: options,
    where: "createJobsHarness options",
  });
  if (options.queue !== undefined && options.queue !== "memory" && options.queue !== "declared") {
    throw new TypeError(
      'createJobsHarness queue must be "memory" for an isolated memory queue or "declared" for the declared producer',
    );
  }
  if (options.queue === "declared") {
    for (const field of ["concurrency", "maxPending"]) {
      if (field in options) {
        throw new Error(
          `createJobsHarness ${field} conflicts with queue: "declared": ${field} bounds the isolated memory queue, so declare it with queue: "memory" instead; the declared producer keeps its declared bounds`,
        );
      }
    }
    if (
      options.runtime !== undefined &&
      options.runtime !== "node" &&
      options.runtime !== "workers"
    ) {
      throw new TypeError(
        'createJobsHarness runtime must be "node" or "workers": it selects which declared transport queue: "declared" runs',
      );
    }
    return { env: options.env, kind: "declared", runtime: options.runtime ?? "node" };
  }
  for (const field of ["env", "runtime"]) {
    if (field in options) {
      throw new Error(
        `createJobsHarness ${field} conflicts with the memory queue choice: ${field} selects the declared producer, so declare it with queue: "declared" instead`,
      );
    }
  }
  if (options.queue === undefined && nodeTransport !== "memory") {
    throw new Error(
      `createJobsHarness queue choice is required: the declared node transport is "${nodeTransport}", so pass queue: "memory" to run handlers through an isolated memory queue instead of the declared producer, or queue: "declared" to run the declared producer with its side effects`,
    );
  }
  return {
    concurrency: options.concurrency as number | undefined,
    kind: "memory",
    maxPending: options.maxPending as number | undefined,
  };
}

function harnessHook<Result>(hook: (() => Result) | null, name: string): () => Result {
  return (): Result => {
    if (hook === null) {
      throw new Error(
        `harness ${name}() is unavailable: the declared producer declares ${name}: null, so the harness cannot report it; assert on the producer's own effects instead, or use queue: "memory" for an isolated memory queue`,
      );
    }
    return hook();
  };
}

interface HarnessQueue<Payloads extends Record<string, unknown>> {
  deadLetters: (() => readonly DeadLetter[]) | null;
  drain: (() => Promise<void>) | null;
  pendingCount: (() => number) | null;
  queue: JobQueue<Payloads>;
}

function buildHarnessQueue<BaseCtx, JobsCtx, Payloads extends Record<string, unknown>>(
  options: JobsHarnessOptions<BaseCtx, JobsCtx, Payloads>,
  choice: HarnessQueueChoice,
  deferred: PromiseWithResolvers<JobsCtx>,
): HarnessQueue<Payloads> {
  if (choice.kind === "declared") {
    const runtime = createJobQueueRuntime<JobsCtx, Payloads>({
      ctx: async () => deferred.promise,
      env: choice.env,
      jobs: options.jobs,
      runtime: choice.runtime,
    });
    return { ...runtime };
  }
  const nodeTransport = options.jobs.queue.node,
    defaults =
      nodeTransport.transport === "memory" ? nodeTransport : { concurrency: 1, maxPending: 10_000 },
    memory = createMemoryJobQueue({
      concurrency: choice.concurrency ?? defaults.concurrency,
      ctx: async () => deferred.promise,
      ...(nodeTransport.transport === "memory"
        ? { deadLetterRetainMs: nodeTransport.deadLetterRetainMs }
        : {}),
      jobs: options.jobs,
      maxPending: choice.maxPending ?? defaults.maxPending,
    });
  return {
    deadLetters: (): readonly DeadLetter[] => memory.deadLetters(),
    drain: async (): Promise<void> => memory.drain(),
    pendingCount: (): number => memory.pendingCount(),
    queue: narrowJobQueue(memory),
  };
}

export function createJobsHarness<
  BaseCtx extends Omit<JobsCtx, "jobQueue">,
  JobsCtx,
  Payloads extends Record<string, unknown>,
>(options: JobsHarnessOptions<BaseCtx, JobsCtx, Payloads>): JobsHarness<BaseCtx, Payloads> {
  const choice = resolveQueueChoice(
      options,
      isRecord(options) ? options.jobs.queue.node.transport : "memory",
    ),
    baseCtx = "createCtx" in options ? options.createCtx() : options.ctx,
    deferred = Promise.withResolvers<JobsCtx>();
  void deferred.promise.catch(() => {});
  const hooks = buildHarnessQueue(options, choice, deferred),
    { queue } = hooks,
    ctx = ((): JobQueueCtx<BaseCtx, Payloads> => {
      try {
        const attached = attachJobQueueProducer(baseCtx, queue);
        deferred.resolve(attached as unknown as JobsCtx);
        return attached;
      } catch (error) {
        deferred.reject(error);
        throw error;
      }
    })();
  return {
    ctx,
    deadLetters: harnessHook(hooks.deadLetters, "deadLetters"),
    drain: harnessHook(hooks.drain, "drain"),
    fireCron: async (
      cron: string,
      scheduledAt: Date = new Date(),
    ): Promise<ScheduledOccurrenceResult[]> => {
      const normalized = assertCronExpression(cron),
        matching = options.jobs.schedules.filter(
          (schedule) =>
            schedule.cron === normalized ||
            cloudflareCronExpressions(schedule.cron).includes(normalized),
        );
      if (matching.length === 0) {
        throw new Error(
          `cron trigger ${JSON.stringify(normalized)} has no declared schedule: declared schedules are ${options.jobs.schedules.map((schedule) => `${schedule.id} (${schedule.cron})`).join(", ")}`,
        );
      }
      const firing = matching.filter(
        (schedule) =>
          schedule.cron === normalized || cronTriggerFires(schedule.cron, normalized, scheduledAt),
      );
      return Promise.all(
        firing.map(async (schedule) =>
          fireScheduledOccurrence({ ctx, jobs: options.jobs as never, schedule, scheduledAt }),
        ),
      );
    },
    fireSchedule: async (
      id: string,
      scheduledAt: Date = new Date(),
    ): Promise<ScheduledOccurrenceResult> => {
      const schedule = options.jobs.schedules.find((candidate) => candidate.id === id);
      if (schedule === undefined) {
        throw new Error(
          `unknown schedule id ${JSON.stringify(id)}: declared schedules are ${options.jobs.schedules.map((candidate) => candidate.id).join(", ")}`,
        );
      }
      return fireScheduledOccurrence({ ctx, jobs: options.jobs as never, schedule, scheduledAt });
    },
    pendingCount: harnessHook(hooks.pendingCount, "pendingCount"),
    queue,
  };
}
