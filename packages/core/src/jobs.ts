import type { Schema } from "@kamski-js/validation";
import { assertKnownKeys } from "./assert.ts";
import {
  assertJobDedupeStore,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./job-dedupe.ts";
import { validateJobPayload } from "./job-payload.ts";
import { resolveJob, resolveSchedules, type ResolvedJob } from "./jobs-resolve.ts";
import {
  isResolvedJobSchedule,
  type JobSchedule,
  type ResolvedJobSchedule,
} from "./job-schedule.ts";
import {
  resolveJobQueueDeclaration,
  type JobQueueDeclaration,
  type ResolvedJobQueueDeclaration,
} from "./job-transport.ts";
import type { JobQueue } from "./job-queue.ts";
import { isRecord } from "./record.ts";
import { bindObservabilityForCtx } from "./define-observability.ts";
import {
  beginJobScope,
  flushAfter,
  scopedCtx,
  type AfterRegistration,
  type RequestCtxFields,
} from "./request-scope.ts";
import { logToScope, runSpan } from "./trace-scope.ts";

export type {
  EnqueueOptions,
  EnqueueResult,
  JobDelayPolicy,
  JobProducer,
  JobQueue,
  JobQueueCtx,
} from "./job-queue.ts";
export type { JobSchedule, ResolvedJobSchedule } from "./job-schedule.ts";

export interface JobRunMeta {
  attempt: number;
  id: string;
  idempotencyKey: string | null;
  scheduleId: string | null;
  scheduledAt: Date | null;
}

export type JobHandler<Ctx, Payload> = (
  ctx: Ctx,
  payload: Payload,
  job: JobRunMeta,
) => Promise<void> | void;

export interface JobDefinition<
  Ctx,
  Payload,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> {
  handler: JobHandler<Ctx & { jobQueue: JobQueue<Payloads> } & RequestCtxFields, Payload>;
  idempotency?: JobIdempotencyPolicy;
  maxAttempts?: number;
  payload: Schema<Payload>;
  retryDelayMs?: number;
}

export type JobDefinitions<Ctx, Payloads extends Record<string, unknown>> = {
  [Name in keyof Payloads]: JobDefinition<Ctx, Payloads[Name], Payloads>;
};

export interface JobsOptions<Ctx, Payloads extends Record<string, unknown>> {
  dedupeStore?: JobDedupeStore | null;
  jobs: JobDefinitions<Ctx, Payloads>;
  onError?(error: unknown, job: { name: string }): void;
  queue?: JobQueueDeclaration<Ctx, Payloads>;
  schedules?: JobSchedule[];
}

export interface JobsDeclaration<
  Ctx = unknown,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly dedupeStore: JobDedupeStore | null;
  readonly __payloads?: Payloads;
  has(name: string): boolean;
  idempotency(name: string): JobIdempotencyPolicy | null;
  maxAttempts(name: string): number;
  readonly names: string[];
  readonly onError: ((error: unknown, job: { name: string }) => void) | null;
  preparePayload(name: string, payload: unknown): { canonical: string; payload: unknown };
  readonly queue: ResolvedJobQueueDeclaration;
  retryDelayMs(name: string): number;
  run(
    ctx: Ctx,
    name: string,
    payload: unknown,
    meta?: Partial<JobRunMeta> & {
      registerAfter?: AfterRegistration | undefined;
      traceparent?: string | null | undefined;
    },
  ): Promise<void>;
  readonly schedules: ResolvedJobSchedule[];
}

export type AnyJobsDeclaration<
  Ctx = never,
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> = JobsDeclaration<Ctx, Payloads>;

const JOBS_BRAND = Symbol.for("kamski.jobsDeclaration");
export function defineJobs<Ctx, Payloads extends Record<string, unknown>>(
  options: JobsOptions<Ctx, Payloads>,
): JobsDeclaration<Ctx, Payloads> {
  if (!isRecord(options)) {
    throw new TypeError("defineJobs options must be an object declaring jobs");
  }
  assertKnownKeys({
    allowed: ["dedupeStore", "jobs", "onError", "queue", "schedules"],
    value: options,
    where: "defineJobs options",
  });
  if (!isRecord(options.jobs)) {
    throw new TypeError("defineJobs jobs must declare at least one job");
  }
  if (Object.keys(options.jobs).length === 0) {
    throw new Error("defineJobs jobs must declare at least one job");
  }
  if (options.onError !== undefined && typeof options.onError !== "function") {
    throw new TypeError("defineJobs onError must be a function");
  }
  const resolved = new Map<string, ResolvedJob>();
  for (const [name, definition] of Object.entries(options.jobs)) {
    resolved.set(name, resolveJob(name, definition));
  }
  const prepare = (name: string, payload: unknown): { canonical: string; payload: unknown } => {
    const job = resolved.get(name);
    if (job === undefined) {
      throw new Error(
        `unknown job "${name}": declared jobs are ${[...resolved.keys()].join(", ")}`,
      );
    }
    const validated = validateJobPayload(name, job.payload, payload);
    return { canonical: validated.canonical, payload: validated.value };
  };
  const schedules = resolveSchedules(options.schedules, resolved, prepare);
  const dedupeStore = assertJobDedupeStore(options.dedupeStore);
  const lookup = (name: string): ResolvedJob => {
    const job = resolved.get(name);
    if (job === undefined) {
      throw new Error(
        `unknown job "${name}": declared jobs are ${[...resolved.keys()].join(", ")}`,
      );
    }
    return job;
  };
  const declaration: JobsDeclaration<Ctx, Payloads> = {
    dedupeStore,
    has: (name) => resolved.has(name),
    idempotency: (name) => lookup(name).idempotency,
    maxAttempts: (name) => lookup(name).maxAttempts,
    names: [...resolved.keys()],
    onError:
      options.onError === undefined
        ? null
        : (error: unknown, job: { name: string }): void => {
            options.onError?.(error, job);
          },
    preparePayload: prepare,
    queue: resolveJobQueueDeclaration(options.queue) as ResolvedJobQueueDeclaration,
    retryDelayMs: (name) => lookup(name).retryDelayMs,
    run: async (ctx, name, payload, meta = {}) => {
      const job = lookup(name);
      const prepared = prepare(name, payload);
      const id = meta.id ?? crypto.randomUUID();
      const scope = beginJobScope({
        jobName: name,
        registerAfter: meta.registerAfter,
        requestId: id,
        traceparent: meta.traceparent,
      });
      bindObservabilityForCtx(scope, ctx);
      if (options.onError !== undefined) {
        scope.onAfterError = (error: unknown): void => {
          options.onError?.(error, { name });
        };
      }
      try {
        await runSpan(
          scope,
          "job.run",
          {
            attempt: meta.attempt ?? 1,
            job: name,
            ...(scope.trace.invalidTraceparent ? { traceparentInvalid: true } : {}),
          },
          async (span) => {
            try {
              await job.handler(scopedCtx(ctx, scope) as never, prepared.payload as never, {
                attempt: meta.attempt ?? 1,
                id,
                idempotencyKey: meta.idempotencyKey ?? null,
                scheduleId: meta.scheduleId ?? null,
                scheduledAt: meta.scheduledAt ?? null,
              });
              logToScope(scope, span.spanId, "info", "job.completed", { job: name });
            } catch (error) {
              logToScope(scope, span.spanId, "error", "job.failed", {
                errorName: error instanceof Error ? error.name : "NonError",
                job: name,
              });
              throw error;
            }
          },
          scope.trace.parentSpanId,
        );
      } finally {
        flushAfter(scope);
      }
    },
    schedules,
  };
  Object.defineProperty(declaration, JOBS_BRAND, { value: true });
  return Object.freeze(declaration);
}

function dedupeStoreShapeOk(value: object): boolean {
  const dedupeStore: unknown = Reflect.get(value, "dedupeStore");
  return dedupeStore === null || dedupeStore === undefined || typeof dedupeStore === "object";
}

export function isJobsDeclaration(value: unknown): value is AnyJobsDeclaration {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (Reflect.get(value, JOBS_BRAND) === true) {
    return true;
  }
  const candidate = value as Partial<AnyJobsDeclaration>;
  return (
    Array.isArray(candidate.names) &&
    candidate.names.every((name) => typeof name === "string") &&
    typeof candidate.has === "function" &&
    typeof candidate.maxAttempts === "function" &&
    typeof candidate.retryDelayMs === "function" &&
    typeof candidate.idempotency === "function" &&
    typeof candidate.preparePayload === "function" &&
    typeof candidate.run === "function" &&
    Array.isArray(candidate.schedules) &&
    candidate.schedules.every((schedule) => isResolvedJobSchedule(schedule)) &&
    typeof Reflect.get(value, "queue") === "object" &&
    Reflect.get(value, "queue") !== null &&
    dedupeStoreShapeOk(value)
  );
}

export function assertJobsDeclaration(value: unknown, where = "jobs"): AnyJobsDeclaration {
  if (!isJobsDeclaration(value)) {
    throw new TypeError(`${where} must be the result of defineJobs`);
  }
  return value;
}
export { createMemoryJobDedupeStore, defineDeferredJobDedupeStore } from "./job-dedupe.ts";
export {
  createMemoryJobQueue,
  type MemoryJobQueue,
  type MemoryJobQueueOptions,
} from "./jobs-memory.ts";
export {
  fireScheduledOccurrence,
  handleScheduled,
  type ScheduledOccurrence,
  type ScheduledOccurrenceResult,
} from "./job-occurrence.ts";
export {
  wrapJobProducer,
  CLOUDFLARE_JOB_DELAY_POLICY,
  MEMORY_JOB_DELAY_POLICY,
} from "./job-queue.ts";
export {
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
  type DeadLetter,
  type PendingJob,
} from "./job-transitions.ts";
export { scheduledOccurrenceId } from "./job-schedule.ts";
export { createQueueProducer, handleQueueBatch } from "./jobs-cloudflare.ts";
export { startJobSchedules } from "./jobs-node.ts";
export { isJobPayloadError, MAX_JOB_MESSAGE_BYTES, type JobPayloadError } from "./job-payload.ts";
export type { JobDedupeStore, JobIdempotencyPolicy } from "./job-dedupe.ts";
export type JobContext<Ctx, Payloads extends Record<string, unknown>> = Ctx & {
  jobQueue: JobQueue<Payloads>;
};
