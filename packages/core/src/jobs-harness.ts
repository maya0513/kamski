import { assertCronExpression, cloudflareCronExpression } from "./cron.ts";
import { fireScheduledOccurrence, type ScheduledOccurrenceResult } from "./job-occurrence.ts";
import type { JobQueue, JobQueueCtx } from "./job-queue.ts";
import { attachJobQueueProducer, narrowJobQueue } from "./job-runtime.ts";
import type { DeadLetter } from "./job-transitions.ts";
import { DEFAULT_DEAD_LETTER_RETAIN_MS } from "./job-transport.ts";
import { createMemoryJobQueue } from "./jobs-memory.ts";
import type { JobsDeclaration } from "./jobs.ts";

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
  concurrency?: number;
  jobs: JobsDeclaration<JobsCtx, Payloads>;
  maxPending?: number;
} & ({ createCtx(): BaseCtx } | { ctx: BaseCtx });

export function createJobsHarness<
  BaseCtx extends Omit<JobsCtx, "jobQueue">,
  JobsCtx,
  Payloads extends Record<string, unknown>,
>(options: JobsHarnessOptions<BaseCtx, JobsCtx, Payloads>): JobsHarness<BaseCtx, Payloads> {
  const nodeTransport = options.jobs.queue.node,
    memoryDefaults =
      nodeTransport.transport === "memory" ? nodeTransport : { concurrency: 1, maxPending: 10_000 };
  let harnessCtx: JobQueueCtx<BaseCtx, Payloads> | null = null;
  const queue = createMemoryJobQueue({
      concurrency: options.concurrency ?? memoryDefaults.concurrency,
      ctx: () => harnessCtx as JobsCtx,
      deadLetterRetainMs: DEFAULT_DEAD_LETTER_RETAIN_MS,
      jobs: options.jobs,
      maxPending: options.maxPending ?? memoryDefaults.maxPending,
    }),
    baseCtx = "createCtx" in options ? options.createCtx() : options.ctx;
  const producer = narrowJobQueue(queue);
  harnessCtx = attachJobQueueProducer(baseCtx, producer);
  const ctx = harnessCtx;
  return {
    ctx,
    deadLetters: (): readonly DeadLetter[] => queue.deadLetters(),
    drain: async (): Promise<void> => queue.drain(),
    fireCron: async (
      cron: string,
      scheduledAt: Date = new Date(),
    ): Promise<ScheduledOccurrenceResult[]> => {
      const normalized = assertCronExpression(cron),
        matching = options.jobs.schedules.filter(
          (schedule) =>
            schedule.cron === normalized || cloudflareCronExpression(schedule.cron) === normalized,
        );
      if (matching.length === 0) {
        throw new Error(
          `cron trigger ${JSON.stringify(normalized)} has no declared schedule: declared schedules are ${options.jobs.schedules.map((schedule) => `${schedule.id} (${schedule.cron})`).join(", ")}`,
        );
      }
      return Promise.all(
        matching.map(async (schedule) =>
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
    pendingCount: (): number => queue.pendingCount(),
    queue: producer,
  };
}
