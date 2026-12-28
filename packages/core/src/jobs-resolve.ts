import type { Schema } from "@kamski-js/validation";
import { assertKnownKeys } from "./assert.ts";
import { assertCronExpression } from "./cron.ts";
import { assertJobIdempotencyPolicy, type JobIdempotencyPolicy } from "./job-dedupe.ts";
import { assertPayloadSchema } from "./job-payload.ts";
import type { JobSchedule, ResolvedJobSchedule } from "./job-schedule.ts";
import type { JobHandler } from "./jobs.ts";
import { deepFreezePlain, isRecord } from "./record.ts";

const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/u;

export interface ResolvedJob {
  handler: JobHandler<never, never>;
  idempotency: JobIdempotencyPolicy | null;
  maxAttempts: number;
  maxAttemptsDeclared: boolean;
  payload: Schema<unknown>;
  retryDelayDeclared: boolean;
  retryDelayMs: number;
}

export function resolveJob(name: string, definition: unknown): ResolvedJob {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(
      `defineJobs job name "${name}" must start with a letter and contain only letters, digits, "_" and "-"`,
    );
  }
  if (!isRecord(definition)) {
    throw new TypeError(`defineJobs job "${name}" must declare { payload, handler }`);
  }
  assertKnownKeys({
    allowed: ["handler", "idempotency", "maxAttempts", "payload", "retryDelayMs"],
    value: definition,
    where: `defineJobs job "${name}"`,
  });
  if (typeof definition.handler !== "function") {
    throw new TypeError(`defineJobs job "${name}" handler must be a function`);
  }
  assertPayloadSchema(name, definition.payload);
  const schema = definition.payload as Schema<unknown>;
  if (schema.description?.kind === "optional") {
    throw new Error(
      `defineJobs job "${name}" payload must not be v.optional: declare the payload the job always receives, using v.nullable for an explicit null`,
    );
  }
  const maxAttempts = definition.maxAttempts ?? 3;
  if (
    !Number.isInteger(maxAttempts) ||
    (maxAttempts as number) < 1 ||
    (maxAttempts as number) > 100
  ) {
    throw new Error(`defineJobs job "${name}" maxAttempts must be an integer from 1 to 100`);
  }
  const retryDelayMs = definition.retryDelayMs ?? 1000;
  if (
    !Number.isInteger(retryDelayMs) ||
    (retryDelayMs as number) < 0 ||
    (retryDelayMs as number) > 86_400_000
  ) {
    throw new Error(`defineJobs job "${name}" retryDelayMs must be an integer from 0 to 86400000`);
  }
  return {
    handler: definition.handler as JobHandler<never, never>,
    idempotency:
      definition.idempotency === undefined
        ? null
        : assertJobIdempotencyPolicy(name, definition.idempotency),
    maxAttempts: maxAttempts as number,
    maxAttemptsDeclared: definition.maxAttempts !== undefined,
    payload: schema,
    retryDelayDeclared: definition.retryDelayMs !== undefined,
    retryDelayMs: retryDelayMs as number,
  };
}

function scheduleEnum<First extends string, Second extends string>(
  schedule: Record<string, unknown>,
  field: string,
  first: First,
  second: Second,
  job: string,
): First | Second {
  const value: unknown = Reflect.get(schedule, field) ?? first;
  if (value !== first && value !== second) {
    throw new Error(
      `defineJobs schedule for job "${job}" ${field} must be "${first}" or "${second}"`,
    );
  }
  return value === first ? first : second;
}

export function resolveSchedules(
  declared: JobSchedule[] | undefined,
  jobs: Map<string, ResolvedJob>,
  prepare: (name: string, payload: unknown) => { canonical: string; payload: unknown },
): ResolvedJobSchedule[] {
  if (declared === undefined) {
    return [];
  }
  if (!Array.isArray(declared)) {
    throw new TypeError("defineJobs schedules must be an array of schedule declarations");
  }
  const resolved: ResolvedJobSchedule[] = [];
  const identities = new Set<string>();
  for (const schedule of declared) {
    if (!isRecord(schedule)) {
      throw new TypeError("defineJobs schedule must be an object declaration");
    }
    assertKnownKeys({
      allowed: ["catchUp", "cron", "delivery", "id", "job", "overlap", "payload", "timeZone"],
      value: schedule,
      where: "defineJobs schedule",
    });
    if (typeof schedule.job !== "string") {
      throw new TypeError("defineJobs schedule job must be the name of a declared job");
    }
    const job = jobs.get(schedule.job);
    if (job === undefined) {
      throw new Error(
        `defineJobs schedule names the undeclared job "${schedule.job}": declared jobs are ${[...jobs.keys()].join(", ")}`,
      );
    }
    const timeZone: unknown = Reflect.get(schedule, "timeZone");
    if (timeZone !== "UTC") {
      throw new Error(
        `defineJobs schedule for job "${schedule.job}": job schedule timeZone must be "UTC": timeZone "${String(timeZone)}" is not supported`,
      );
    }
    const cron = assertCronExpression(schedule.cron);
    const delivery = scheduleEnum(schedule, "delivery", "enqueue", "direct", schedule.job);
    const overlap = scheduleEnum(schedule, "overlap", "allow", "skip", schedule.job);
    const catchUp = scheduleEnum(schedule, "catchUp", "skip", "latest", schedule.job);
    if (
      schedule.id !== undefined &&
      (typeof schedule.id !== "string" || !NAME_PATTERN.test(schedule.id))
    ) {
      throw new Error(
        `defineJobs schedule id "${schedule.id}" must start with a letter and contain only letters, digits, "_" and "-"`,
      );
    }
    const id = schedule.id ?? `${schedule.job}:${cron}`;
    if (delivery === "direct" && job.retryDelayDeclared) {
      throw new Error(
        `defineJobs schedule "${id}" delivers job "${schedule.job}" directly: remove retryDelayMs, because a direct schedule is not retried`,
      );
    }
    if (delivery === "direct" && job.maxAttemptsDeclared && job.maxAttempts !== 1) {
      throw new Error(
        `defineJobs schedule "${id}" delivers job "${schedule.job}" directly, so the job is not retried and waits for the next tick: declare maxAttempts: 1 for a direct schedule`,
      );
    }
    if (identities.has(id)) {
      throw new Error(
        `defineJobs schedule "${id}" with cron "${cron}" is declared twice: declare a distinct id for each schedule`,
      );
    }
    identities.add(id);
    const prepared = prepare(schedule.job, schedule.payload);
    resolved.push(
      Object.freeze({
        catchUp,
        cron,
        delivery,
        id,
        job: schedule.job,
        overlap,
        payload: deepFreezePlain(prepared.payload),
        timeZone: "UTC",
      }),
    );
  }
  return resolved;
}
