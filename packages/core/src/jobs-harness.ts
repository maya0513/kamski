import { assertKnownKeys } from "./assert.ts";
import { cloudflareCronExpressions } from "./cron.ts";
import { createJobQueueRuntime, type JobQueueRuntime } from "./job-runtime.ts";
import { fireScheduledOccurrence, type ScheduledOccurrenceResult } from "./job-occurrence.ts";
import { createMemoryJobQueue } from "./jobs-memory.ts";
import { attachOccurrenceEnqueue, type JobQueue } from "./job-queue.ts";
import type { DeadLetter } from "./job-transitions.ts";
import { createMemoryJobDedupeStore } from "./job-dedupe.ts";
import { assertJobsDeclaration, type AnyJobsDeclaration, type JobsDeclaration } from "./jobs.ts";

export interface JobsHarnessOptions<Ctx, Payloads extends Record<string, unknown>> {
  concurrency?: number;
  createCtx?(): Ctx;
  ctx?: Ctx;
  env?: unknown;
  jobs: JobsDeclaration<NoInfer<Ctx> & { jobQueue: JobQueue<Payloads> }, Payloads>;
  maxPending?: number;
  payloads?: Payloads;
  queue?: "declared" | "memory";
  runtime?: "node" | "workers";
}

export interface JobsHarness<Ctx, Payloads extends Record<string, unknown>> {
  ctx: Ctx & { jobQueue: JobQueue<Payloads> };
  deadLetters(): DeadLetter[];
  drain(): Promise<void>;
  fireCron(cron: string, scheduledAt?: Date): Promise<ScheduledOccurrenceResult[]>;
  fireSchedule(id: string, scheduledAt?: Date): Promise<ScheduledOccurrenceResult>;
  pendingCount(): number;
  queue: JobQueue<Payloads>;
}

function validateHarnessOptions<Ctx, Payloads extends Record<string, unknown>>(
  options: JobsHarnessOptions<Ctx, Payloads>,
  jobs: ReturnType<typeof assertJobsDeclaration>,
): void {
  assertKnownKeys({
    allowed: ["concurrency", "createCtx", "ctx", "env", "jobs", "maxPending", "queue", "runtime"],
    value: options,
    where: "createJobsHarness options",
  });
  const queueChoice: unknown = options.queue;
  if (queueChoice !== undefined && queueChoice !== "memory" && queueChoice !== "declared") {
    throw new Error('createJobsHarness queue must be "memory" or "declared"');
  }
  const runtimeChoice: unknown = options.runtime;
  if (runtimeChoice !== undefined && runtimeChoice !== "node" && runtimeChoice !== "workers") {
    throw new Error('createJobsHarness runtime must be "node" or "workers"');
  }
  if (options.queue === "declared") {
    if (options.concurrency !== undefined) {
      throw new Error(
        'createJobsHarness concurrency conflicts with queue: "declared": the declared transport owns its bounds',
      );
    }
    if (options.maxPending !== undefined) {
      throw new Error(
        'createJobsHarness maxPending conflicts with queue: "declared": the declared transport owns its bounds',
      );
    }
  }
  if (options.queue === "memory") {
    if (options.env !== undefined) {
      throw new Error(
        "createJobsHarness env conflicts with the memory queue choice: env only feeds the declared producer",
      );
    }
    if (options.runtime !== undefined) {
      throw new Error(
        "createJobsHarness runtime conflicts with the memory queue choice: runtime only selects the declared producer",
      );
    }
  }
  if (options.queue === undefined && options.runtime !== undefined) {
    throw new Error(
      'createJobsHarness runtime selects the declared producer: declare it with queue: "declared" instead',
    );
  }
  if (options.queue === undefined && jobs.queue.node.transport !== "memory") {
    throw new Error(
      'createJobsHarness: the declared node transport is not memory, so pass queue: "memory" to run handlers through an isolated memory queue instead of the declared producer, or queue: "declared" to run the declared producer with its side effects',
    );
  }
}

function isolateDedupeStore(jobs: ReturnType<typeof assertJobsDeclaration>): AnyJobsDeclaration {
  if (jobs.dedupeStore === null) {
    return jobs;
  }
  return { ...jobs, dedupeStore: createMemoryJobDedupeStore() };
}

function createHarnessRuntime<Ctx, Payloads extends Record<string, unknown>>(
  options: JobsHarnessOptions<Ctx, Payloads>,
  jobs: ReturnType<typeof assertJobsDeclaration>,
  ctx: Ctx & { jobQueue: JobQueue<Payloads> },
): JobQueueRuntime<Payloads> {
  if (options.queue === "declared") {
    return createJobQueueRuntime({
      ctx: () => ctx,
      env: options.env,
      jobs,
      runtime: options.runtime ?? "node",
    });
  }
  const nodeMemory = jobs.queue.node.transport === "memory" ? jobs.queue.node : null;
  const memory = createMemoryJobQueue({
    concurrency: options.concurrency ?? nodeMemory?.concurrency,
    ctx: () => ctx,
    deadLetterRetainMs: nodeMemory?.deadLetterRetainMs,
    jobs,
    maxPending: options.maxPending ?? nodeMemory?.maxPending,
  });
  const queue: JobQueue<Payloads> = {
    delayPolicy: memory.delayPolicy,
    enqueue: (name, payload, enqueueOptions) => memory.enqueue(name, payload, enqueueOptions),
  };
  attachOccurrenceEnqueue(queue, memory.enqueueOccurrence);
  return {
    deadLetters: memory.deadLetters,
    drain: memory.drain,
    pendingCount: memory.pendingCount,
    queue,
  };
}

function unavailable(hook: string): Error {
  return new Error(
    `harness ${hook}() is unavailable: the declared producer declares ${hook}: null`,
  );
}

async function fireMatching(
  schedules: readonly ReturnType<typeof assertJobsDeclaration>["schedules"][number][],
  fire: (
    schedule: ReturnType<typeof assertJobsDeclaration>["schedules"][number],
  ) => Promise<ScheduledOccurrenceResult>,
): Promise<ScheduledOccurrenceResult[]> {
  const [schedule, ...rest] = schedules;
  if (schedule === undefined) {
    return [];
  }
  const first = await fire(schedule);
  return [first, ...(await fireMatching(rest, fire))];
}

export function createJobsHarness<Ctx, Payloads extends Record<string, unknown>>(
  options: JobsHarnessOptions<Ctx, Payloads>,
): JobsHarness<Ctx, Payloads> {
  const optionsCandidate: unknown = options;
  if (typeof optionsCandidate !== "object" || optionsCandidate === null) {
    throw new TypeError("createJobsHarness options must be an object");
  }
  const declaredJobs = assertJobsDeclaration(options.jobs, "createJobsHarness jobs");
  validateHarnessOptions(options, declaredJobs);
  const jobs = isolateDedupeStore(declaredJobs);
  const baseCtx = options.createCtx === undefined ? options.ctx : options.createCtx();
  if (typeof baseCtx !== "object" || baseCtx === null) {
    throw new TypeError("createJobsHarness createCtx must return an object ctx");
  }
  if ("jobQueue" in baseCtx) {
    throw new Error(
      "createJobsHarness ctx already declares jobQueue: remove it so the harness can attach its queue",
    );
  }
  const ctx = baseCtx as Ctx & { jobQueue: JobQueue<Payloads> };
  const runtime = createHarnessRuntime(options, jobs, ctx);
  Object.defineProperty(ctx, "jobQueue", {
    configurable: true,
    enumerable: true,
    value: runtime.queue,
    writable: true,
  });
  return {
    ctx,
    deadLetters: (): DeadLetter[] => {
      if (runtime.deadLetters === null) {
        throw unavailable("deadLetters");
      }
      return runtime.deadLetters();
    },
    drain: (): Promise<void> => {
      if (runtime.drain === null) {
        throw unavailable("drain");
      }
      return runtime.drain();
    },
    fireCron: async (
      cron: string,
      scheduledAt: Date = new Date(),
    ): Promise<ScheduledOccurrenceResult[]> => {
      const matching = jobs.schedules.filter(
        (schedule) =>
          schedule.cron === cron || cloudflareCronExpressions(schedule.cron).includes(cron),
      );
      if (matching.length === 0) {
        throw new Error(
          `no declared schedule matches the cron "${cron}": declared schedules are ${jobs.schedules.map((schedule) => schedule.cron).join(", ")}`,
        );
      }
      return fireMatching(matching, (schedule) =>
        fireScheduledOccurrence({ ctx, jobs, schedule, scheduledAt }),
      );
    },
    fireSchedule: async (
      id: string,
      scheduledAt: Date = new Date(),
    ): Promise<ScheduledOccurrenceResult> => {
      const schedule = jobs.schedules.find((declared) => declared.id === id);
      if (schedule === undefined) {
        throw new Error(
          `unknown schedule id "${id}": declared schedules are ${jobs.schedules.map((declared) => declared.id).join(", ")}`,
        );
      }
      return fireScheduledOccurrence({ ctx, jobs, schedule, scheduledAt });
    },
    pendingCount: (): number => {
      if (runtime.pendingCount === null) {
        throw unavailable("pendingCount");
      }
      return runtime.pendingCount();
    },
    queue: runtime.queue,
  };
}
