import type { Schema } from "@kamski-js/validation";
import { assertCronExpression } from "./cron.ts";
import {
  assertJobDedupeStore,
  assertJobIdempotencyPolicy,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./job-dedupe.ts";
import { assertPayloadSchema, validateJobPayload, type PreparedJobPayload } from "./job-payload.ts";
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
export {
  createMemoryJobDedupeStore,
  defineDeferredJobDedupeStore,
  type DeferredJobDedupeStore,
  type JobDedupeClaim,
  type JobDedupeRecord,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./job-dedupe.ts";
export { createMemoryJobQueue, type MemoryJobQueue } from "./jobs-memory.ts";

export interface JobContext {
  attempt: number;
  id: string;
  idempotencyKey: string | null;
  name: string;
  scheduledAt: Date | null;
}

export interface JobRunMeta {
  attempt?: number;
  id?: string;
  idempotencyKey?: string | null;
  scheduledAt?: Date | null;
}

export type JobHandler<Ctx, Payload> = (
  ctx: Ctx,
  payload: Payload,
  job: JobContext,
) => Promise<void> | void;

export interface JobDefinition<Ctx, Payload> {
  handler: JobHandler<Ctx, Payload>;
  idempotency?: JobIdempotencyPolicy;
  maxAttempts?: number;
  payload: Schema<Payload>;
  retryDelayMs?: number;
}

export type JobDefinitions<Ctx, Payloads extends Record<string, unknown>> = {
  [Name in keyof Payloads]: JobDefinition<Ctx, Payloads[Name]>;
};

export type JobSchedule<Payloads extends Record<string, unknown> = Record<string, unknown>> = {
  [Name in Extract<keyof Payloads, string>]: {
    cron: string;
    job: Name;
    payload: Payloads[Name];
    timeZone: "UTC";
  };
}[Extract<keyof Payloads, string>];

export interface JobsOptions<Ctx, Payloads extends Record<string, unknown>> {
  dedupeStore?: JobDedupeStore;
  jobs: JobDefinitions<Ctx, Payloads>;
  schedules?: readonly JobSchedule<Payloads>[];
}

interface ResolvedJob<Ctx> {
  handler: JobHandler<Ctx, never>;
  idempotency: JobIdempotencyPolicy | null;
  maxAttempts: number;
  payload: Schema<unknown>;
  retryDelayMs: number;
}

export interface JobsDeclaration<
  Ctx,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> {
  dedupeStore: JobDedupeStore | null;
  has(name: string): boolean;
  idempotency(name: string): JobIdempotencyPolicy | null;
  maxAttempts(name: string): number;
  names: readonly string[];
  preparePayload(name: string, payload: unknown): PreparedJobPayload;
  retryDelayMs(name: string): number;
  run<Name extends keyof Payloads>(
    ctx: Ctx,
    name: Name,
    payload: Payloads[Name],
    meta?: JobRunMeta,
  ): Promise<void>;
  schedules: readonly JobSchedule<Payloads>[];
}

export interface AnyJobsDeclaration<Ctx> {
  dedupeStore: JobDedupeStore | null;
  has(name: string): boolean;
  idempotency(name: string): JobIdempotencyPolicy | null;
  maxAttempts(name: string): number;
  names: readonly string[];
  preparePayload(name: string, payload: unknown): PreparedJobPayload;
  retryDelayMs(name: string): number;
  run(ctx: Ctx, name: string, payload: unknown, meta?: JobRunMeta): Promise<void>;
  schedules: readonly { cron: string; job: string; payload: unknown; timeZone: "UTC" }[];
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
    ["handler", "idempotency", "maxAttempts", "payload", "retryDelayMs"],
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
    idempotency: assertJobIdempotencyPolicy(name, definition.idempotency),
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
  assertKnownKeys(options, ["dedupeStore", "jobs", "schedules"], "defineJobs options");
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
    assertKnownKeys(schedule, ["cron", "job", "payload", "timeZone"], "job schedule");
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
    const timeZone: unknown = schedule.timeZone;
    if (typeof timeZone !== "string") {
      throw new TypeError(
        'job schedule timeZone must be "UTC": schedules always run in UTC on Node and on Cloudflare, so convert a local time to UTC and declare timeZone: "UTC"',
      );
    }
    if (timeZone !== "UTC") {
      throw new Error(
        `job schedule timeZone ${JSON.stringify(timeZone)} is not supported: schedules always run in UTC on Node and on Cloudflare, so convert the local time to UTC and declare timeZone: "UTC"`,
      );
    }
    const prepared = validateJobPayload(schedule.job, job.payload, schedule.payload);
    schedules.push(
      Object.freeze({
        cron: assertCronExpression(schedule.cron),
        job: schedule.job,
        payload: prepared.payload,
        timeZone: "UTC",
      }) as JobSchedule<Payloads>,
    );
  }
  const declaration: JobsDeclaration<Ctx, Payloads> = {
    dedupeStore: assertJobDedupeStore(options.dedupeStore),
    has: (name: string): boolean => resolved.has(name),
    idempotency: (name: string): JobIdempotencyPolicy | null => jobOf(name).idempotency,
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
        idempotencyKey: meta.idempotencyKey ?? null,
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
    !value.schedules.every(
      (schedule) =>
        isRecord(schedule) &&
        typeof schedule.cron === "string" &&
        typeof schedule.job === "string" &&
        schedule.timeZone === "UTC",
    ) ||
    typeof value.run !== "function" ||
    typeof value.has !== "function" ||
    typeof value.preparePayload !== "function" ||
    typeof value.idempotency !== "function"
  ) {
    throw new TypeError(
      "kamski server declaration jobs must be the result of defineJobs({ jobs, schedules })",
    );
  }
  return value as unknown as JobsDeclaration<never>;
}
