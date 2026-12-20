import type { Schema } from "@kamski-js/validation";
import { assertPositiveInteger } from "./assert.ts";
import { assertCronExpression } from "./cron.ts";
import {
  assertJobMessageSize,
  assertPayloadSchema,
  isJobPayloadError,
  validateJobPayload,
  type PreparedJobPayload,
} from "./job-payload.ts";
import {
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
  type DeadLetter,
  type PendingJob,
} from "./job-transitions.ts";
import {
  MEMORY_JOB_DELAY_POLICY,
  resolveEnqueueOptions,
  type EnqueueResult,
  type JobQueue,
} from "./job-queue.ts";
import { isRecord } from "./record.ts";

export {
  CLOUDFLARE_JOB_DELAY_POLICY,
  MEMORY_JOB_DELAY_POLICY,
  type EnqueueOptions,
  type EnqueueResult,
  type JobDelayPolicy,
  type JobQueue,
} from "./job-queue.ts";

export {
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
  type DeadLetter,
  type JobFailureTransition,
  type PendingJob,
} from "./job-transitions.ts";
export { isJobPayloadError, MAX_JOB_MESSAGE_BYTES, type JobPayloadError } from "./job-payload.ts";

export interface JobContext {
  attempt: number;
  id: string;
  name: string;
  scheduledAt: Date | null;
}

export type JobHandler<Ctx, Payload> = (
  ctx: Ctx,
  payload: Payload,
  job: JobContext,
) => Promise<void> | void;

export interface JobDefinition<Ctx, Payload> {
  handler: JobHandler<Ctx, Payload>;
  maxAttempts?: number;
  payload: Schema<Payload>;
  retryDelayMs?: number;
}

export type JobDefinitions<Ctx, Payloads extends Record<string, unknown>> = {
  [Name in keyof Payloads]: JobDefinition<Ctx, Payloads[Name]>;
};

export type JobSchedule<Payloads extends Record<string, unknown> = Record<string, unknown>> = {
  [Name in Extract<keyof Payloads, string>]: { cron: string; job: Name; payload: Payloads[Name] };
}[Extract<keyof Payloads, string>];

export interface JobsOptions<Ctx, Payloads extends Record<string, unknown>> {
  jobs: JobDefinitions<Ctx, Payloads>;
  schedules?: readonly JobSchedule<Payloads>[];
}

interface ResolvedJob<Ctx> {
  handler: JobHandler<Ctx, never>;
  maxAttempts: number;
  payload: Schema<unknown>;
  retryDelayMs: number;
}

export interface JobsDeclaration<
  Ctx,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> {
  has(name: string): boolean;
  maxAttempts(name: string): number;
  names: readonly string[];
  preparePayload(name: string, payload: unknown): PreparedJobPayload;
  retryDelayMs(name: string): number;
  run<Name extends keyof Payloads>(
    ctx: Ctx,
    name: Name,
    payload: Payloads[Name],
    meta?: { attempt?: number; id?: string; scheduledAt?: Date | null },
  ): Promise<void>;
  schedules: readonly JobSchedule<Payloads>[];
}

export interface AnyJobsDeclaration<Ctx> {
  has(name: string): boolean;
  maxAttempts(name: string): number;
  names: readonly string[];
  preparePayload(name: string, payload: unknown): PreparedJobPayload;
  retryDelayMs(name: string): number;
  run(
    ctx: Ctx,
    name: string,
    payload: unknown,
    meta?: { attempt?: number; id?: string; scheduledAt?: Date | null },
  ): Promise<void>;
  schedules: readonly { cron: string; job: string; payload: unknown }[];
}

const JOB_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,127}$/u;

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Error(
        `${where} has an unknown field "${key}": known fields are ${allowed.join(", ")}`,
      );
    }
  }
}

function resolveJob<Ctx>(name: string, definition: unknown): ResolvedJob<Ctx> {
  if (!isRecord(definition)) {
    throw new TypeError(
      `job "${name}" must declare { payload, handler }: a bare handler has no payload schema to validate against`,
    );
  }
  assertKnownKeys(
    definition,
    ["handler", "maxAttempts", "payload", "retryDelayMs"],
    `job "${name}"`,
  );
  const payload = assertPayloadSchema(name, definition.payload);
  if (typeof definition.handler !== "function") {
    throw new TypeError(`job "${name}" handler must be a function`);
  }
  const maxAttempts = (definition.maxAttempts ?? 3) as number,
    retryDelayMs = (definition.retryDelayMs ?? 1000) as number;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) {
    throw new Error(`job "${name}" maxAttempts must be an integer from 1 to 100`);
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 3_600_000) {
    throw new Error(`job "${name}" retryDelayMs must be an integer from 0 to 3600000`);
  }
  return {
    handler: definition.handler as JobHandler<Ctx, never>,
    maxAttempts,
    payload,
    retryDelayMs,
  };
}

export function defineJobs<Ctx, Payloads extends Record<string, unknown>>(
  options: JobsOptions<Ctx, Payloads>,
): JobsDeclaration<Ctx, Payloads> {
  if (!isRecord(options)) {
    throw new TypeError("defineJobs options must be an object");
  }
  assertKnownKeys(options, ["jobs", "schedules"], "defineJobs options");
  if (!isRecord(options.jobs)) {
    throw new TypeError("defineJobs jobs must declare at least one job");
  }
  if (Object.keys(options.jobs).length === 0) {
    throw new Error("defineJobs jobs must declare at least one job");
  }
  const resolved = new Map<string, ResolvedJob<Ctx>>();
  for (const [name, definition] of Object.entries(options.jobs)) {
    if (!JOB_NAME.test(name)) {
      throw new Error(
        `job name ${JSON.stringify(name)} must start with a letter and contain only letters, digits, "-" and "_"`,
      );
    }
    resolved.set(name, resolveJob(name, definition));
  }
  const jobOf = (name: string): ResolvedJob<Ctx> => {
    const job = resolved.get(name);
    if (job === undefined) {
      throw new Error(
        `unknown job ${JSON.stringify(name)}: declared jobs are ${[...resolved.keys()].join(", ")}`,
      );
    }
    return job;
  };
  const schedules: JobSchedule<Payloads>[] = [];
  for (const schedule of options.schedules ?? []) {
    if (!isRecord(schedule)) {
      throw new TypeError("job schedule must be an object");
    }
    assertKnownKeys(schedule, ["cron", "job", "payload"], "job schedule");
    if (typeof schedule.job !== "string") {
      throw new TypeError(
        `job schedule names an undeclared job ${JSON.stringify(schedule.job)}: declared jobs are ${[...resolved.keys()].join(", ")}`,
      );
    }
    const job = resolved.get(schedule.job);
    if (job === undefined) {
      throw new Error(
        `job schedule names an undeclared job ${JSON.stringify(schedule.job)}: declared jobs are ${[...resolved.keys()].join(", ")}`,
      );
    }
    const prepared = validateJobPayload(schedule.job, job.payload, schedule.payload);
    schedules.push(
      Object.freeze({
        cron: assertCronExpression(schedule.cron),
        job: schedule.job,
        payload: prepared.payload,
      }) as JobSchedule<Payloads>,
    );
  }
  const declaration: JobsDeclaration<Ctx, Payloads> = {
    has: (name: string): boolean => resolved.has(name),
    maxAttempts: (name: string): number => jobOf(name).maxAttempts,
    names: Object.freeze([...resolved.keys()]),
    preparePayload: (name: string, payload: unknown): PreparedJobPayload =>
      validateJobPayload(name, jobOf(name).payload, payload),
    retryDelayMs: (name: string): number => jobOf(name).retryDelayMs,
    async run(ctx, name, payload, meta = {}): Promise<void> {
      const jobName = name as string,
        job = jobOf(jobName),
        prepared = validateJobPayload(jobName, job.payload, payload);
      await job.handler(ctx, prepared.payload as never, {
        attempt: meta.attempt ?? 1,
        id: meta.id ?? crypto.randomUUID(),
        name: jobName,
        scheduledAt: meta.scheduledAt ?? null,
      });
    },
    schedules: Object.freeze(schedules),
  };
  return Object.freeze(declaration);
}

export function assertJobsDeclaration(value: unknown): JobsDeclaration<never> {
  if (
    !isRecord(value) ||
    !Array.isArray(value.names) ||
    !Array.isArray(value.schedules) ||
    typeof value.run !== "function" ||
    typeof value.has !== "function" ||
    typeof value.preparePayload !== "function"
  ) {
    throw new TypeError(
      "kamski server declaration jobs must be the result of defineJobs({ jobs, schedules })",
    );
  }
  return value as unknown as JobsDeclaration<never>;
}

export interface MemoryJobQueue<
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> extends JobQueue<Payloads> {
  deadLetters(): readonly DeadLetter[];
  drain(): Promise<void>;
  pendingCount(): number;
}

export function createMemoryJobQueue<Ctx, Payloads extends Record<string, unknown>>(options: {
  concurrency?: number;
  ctx(): Ctx | Promise<Ctx>;
  jobs: JobsDeclaration<Ctx, Payloads>;
  maxPending?: number;
}): MemoryJobQueue<Payloads> {
  const concurrency = options.concurrency ?? 1,
    maxPending = options.maxPending ?? 10_000;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 100) {
    throw new Error("job queue concurrency must be an integer from 1 to 100");
  }
  assertPositiveInteger("job queue maxPending", maxPending);
  const pending: PendingJob[] = [],
    dead: DeadLetter[] = [],
    waiters: (() => void)[] = [];
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const notify = (): void => {
    if (pending.length === 0 && active === 0) {
      for (const waiter of waiters.splice(0)) {
        waiter();
      }
    }
  };

  const processJob = async (job: PendingJob): Promise<void> => {
    try {
      await options.jobs.run(await options.ctx(), job.name, job.payload as never, {
        attempt: job.attempt,
        id: job.id,
      });
    } catch (error) {
      if (isJobPayloadError(error)) {
        dead.push({
          attempts: job.attempt,
          errorName: error.name,
          id: job.id,
          name: job.name,
          payload: job.payload,
        });
      } else {
        const transition = jobFailureTransition(job, {
          errorName: error instanceof Error ? error.name : "UnknownError",
          maxAttempts: options.jobs.maxAttempts(job.name),
          now: Date.now(),
          retryDelayMs: options.jobs.retryDelayMs(job.name),
        });
        if (transition.kind === "retry") {
          pending.push(transition.job);
        } else {
          dead.push(transition.letter);
        }
      }
    } finally {
      active -= 1;
      pump();
      notify();
    }
  };

  const pump = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    while (active < concurrency) {
      const index = nextRunnableJobIndex(pending, Date.now());
      if (index === -1) {
        break;
      }
      const [job] = pending.splice(index, 1) as [PendingJob];
      active += 1;
      void processJob(job);
    }
    if (pending.length > 0 && active < concurrency) {
      const nextAt = Math.min(...pending.map((job) => job.runAt));
      const waitMs = Math.min(Math.max(0, nextAt - Date.now()), 2_147_483_647);
      timer = setTimeout(pump, waitMs);
      (timer as { unref?(): void }).unref?.();
    }
    notify();
  };

  return {
    deadLetters: (): readonly DeadLetter[] => [...dead],
    delayPolicy: MEMORY_JOB_DELAY_POLICY,
    drain: (): Promise<void> =>
      pending.length > 0 || active > 0
        ? new Promise<void>((resolve) => {
            waiters.push(resolve);
          })
        : Promise.resolve(),
    enqueue: async (name, payload, enqueueOptions = {}): Promise<EnqueueResult> => {
      const jobName = name as string,
        prepared = options.jobs.preparePayload(jobName, payload),
        { delayMs, id } = resolveEnqueueOptions(enqueueOptions, MEMORY_JOB_DELAY_POLICY);
      assertJobMessageSize(jobName, { id, name: jobName, payload: prepared.payload });
      if (!jobQueueAccepts(pending.length, maxPending)) {
        throw new Error(
          `job queue is full with ${maxPending} pending jobs: enqueue later, or raise maxPending`,
        );
      }
      pending.push({
        attempt: 1,
        id,
        name: jobName,
        payload: prepared.payload,
        runAt: Date.now() + delayMs,
      });
      pump();
      return { effectiveDelayMs: delayMs, id };
    },
    pendingCount: (): number => pending.length,
  };
}
