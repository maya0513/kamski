import { assertCronExpression } from "./cron.ts";
import { validateJobPayload, type PreparedJobPayload } from "./job-payload.ts";
import { deepFreezePlain, isRecord } from "./record.ts";
import type { Schema } from "@kamski-js/validation";

export type JobScheduleDelivery = "direct" | "enqueue";
export type JobScheduleOverlap = "allow" | "skip";
export type JobScheduleCatchUp = "latest" | "skip";

export type JobSchedule<Payloads extends Record<string, unknown> = Record<string, unknown>> = {
  [Name in Extract<keyof Payloads, string>]: {
    catchUp?: JobScheduleCatchUp;
    cron: string;
    delivery?: JobScheduleDelivery;
    id?: string;
    job: Name;
    overlap?: JobScheduleOverlap;
    payload: Payloads[Name];
    timeZone: "UTC";
  };
}[Extract<keyof Payloads, string>];

export type ResolvedJobSchedule<
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> = {
  [Name in Extract<keyof Payloads, string>]: {
    catchUp: JobScheduleCatchUp;
    cron: string;
    delivery: JobScheduleDelivery;
    id: string;
    job: Name;
    overlap: JobScheduleOverlap;
    payload: Payloads[Name];
    timeZone: "UTC";
  };
}[Extract<keyof Payloads, string>];

export type AnyResolvedJobSchedule = ResolvedJobSchedule;

export interface ScheduledOccurrence {
  id: string;
  scheduleId: string;
  scheduledTime: number;
}

export function scheduledOccurrenceId(scheduleId: string, scheduledTime: number): string {
  return `${scheduleId}@${new Date(scheduledTime).toISOString()}`;
}

const SCHEDULE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,127}$/u;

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

export interface ScheduleJobInfo {
  explicitMaxAttempts: boolean;
  explicitRetryDelayMs: boolean;
  maxAttempts: number;
  payload: Schema<unknown>;
}

function assertSchedulePolicies(
  schedule: Record<string, unknown>,
  job: ScheduleJobInfo,
): { catchUp: JobScheduleCatchUp; delivery: JobScheduleDelivery; overlap: JobScheduleOverlap } {
  const delivery: unknown = schedule.delivery ?? "enqueue",
    overlap: unknown = schedule.overlap ?? "allow",
    catchUp: unknown = schedule.catchUp ?? "skip";
  if (delivery !== "enqueue" && delivery !== "direct") {
    throw new Error(
      `job schedule delivery must be "enqueue" or "direct": "enqueue" runs the job through the queue with its declared retries, and "direct" runs it in the cron handler and waits for the next tick on failure`,
    );
  }
  if (overlap !== "allow" && overlap !== "skip") {
    throw new Error(
      `job schedule overlap must be "allow" or "skip": "skip" drops an occurrence while the previous occurrence of the same schedule is still pending or running`,
    );
  }
  if (catchUp !== "skip" && catchUp !== "latest") {
    throw new Error(
      `job schedule catchUp must be "skip" or "latest": "skip" drops occurrences missed while the process was stopped, and "latest" fires the most recent missed occurrence once on start`,
    );
  }
  if (delivery === "direct" && job.explicitMaxAttempts && job.maxAttempts !== 1) {
    throw new Error(
      `job schedule for job "${String(schedule.job)}" declares delivery "direct" but the job declares maxAttempts ${job.maxAttempts}: a direct occurrence is not retried and waits for the next tick, so declare maxAttempts: 1 or delivery: "enqueue"`,
    );
  }
  if (delivery === "direct" && job.explicitRetryDelayMs) {
    throw new Error(
      `job schedule for job "${String(schedule.job)}" declares delivery "direct" but the job declares retryDelayMs: a direct occurrence is not retried, so remove retryDelayMs or declare delivery: "enqueue"`,
    );
  }
  return { catchUp, delivery, overlap };
}

export function resolveJobSchedules<Payloads extends Record<string, unknown>>(args: {
  jobInfo(name: string): ScheduleJobInfo | undefined;
  jobNames: readonly string[];
  schedules: readonly JobSchedule<Payloads>[] | undefined;
}): readonly ResolvedJobSchedule<Payloads>[] {
  const resolved: ResolvedJobSchedule<Payloads>[] = [],
    seenIds = new Set<string>();
  for (const schedule of args.schedules ?? []) {
    if (!isRecord(schedule)) {
      throw new TypeError("job schedule must be an object");
    }
    assertKnownKeys(
      schedule,
      ["catchUp", "cron", "delivery", "id", "job", "overlap", "payload", "timeZone"],
      "job schedule",
    );
    if (typeof schedule.job !== "string") {
      throw new TypeError(
        `job schedule names an undeclared job ${JSON.stringify(schedule.job)}: declared jobs are ${args.jobNames.join(", ")}`,
      );
    }
    const job = args.jobInfo(schedule.job);
    if (job === undefined) {
      throw new Error(
        `job schedule names an undeclared job ${JSON.stringify(schedule.job)}: declared jobs are ${args.jobNames.join(", ")}`,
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
    const cron = assertCronExpression(schedule.cron),
      { catchUp, delivery, overlap } = assertSchedulePolicies(schedule, job);
    const declaredId: unknown = schedule.id;
    if (
      declaredId !== undefined &&
      (typeof declaredId !== "string" || !SCHEDULE_ID.test(declaredId))
    ) {
      throw new Error(
        `job schedule id ${JSON.stringify(declaredId)} must start with a letter and contain only letters, digits, "-" and "_"`,
      );
    }
    const id = declaredId ?? `${schedule.job}:${cron}`;
    if (id.length > 256) {
      throw new Error(
        `job schedule id for job "${schedule.job}" is longer than 256 characters: declare a short id on the schedule, because the id is part of every occurrence identity`,
      );
    }
    if (seenIds.has(id)) {
      throw new Error(
        `job schedules declare the schedule id ${JSON.stringify(id)} twice: the id is the schedule identity occurrences are deduplicated and overlap-checked by, so declare a distinct id on each schedule`,
      );
    }
    seenIds.add(id);
    const prepared: PreparedJobPayload = validateJobPayload(
      schedule.job,
      job.payload,
      schedule.payload,
    );
    resolved.push(
      Object.freeze({
        catchUp,
        cron,
        delivery,
        id,
        job: schedule.job,
        overlap,
        payload: deepFreezePlain(prepared.payload, { respectMutable: false }),
        timeZone: "UTC",
      }) as unknown as ResolvedJobSchedule<Payloads>,
    );
  }
  return Object.freeze(resolved);
}

export function isResolvedJobSchedule(value: unknown): value is AnyResolvedJobSchedule {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.cron === "string" &&
    typeof value.job === "string" &&
    value.timeZone === "UTC" &&
    (value.delivery === "enqueue" || value.delivery === "direct") &&
    (value.overlap === "allow" || value.overlap === "skip") &&
    (value.catchUp === "skip" || value.catchUp === "latest")
  );
}
