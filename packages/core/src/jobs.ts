import { assertPositiveInteger } from "./assert.ts";
import { assertCronExpression } from "./cron.ts";
import { isRecord } from "./record.ts";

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

export interface JobOptions<Ctx, Payload> {
  handler: JobHandler<Ctx, Payload>;
  maxAttempts?: number;
  retryDelayMs?: number;
}

export type JobDefinition<Ctx> = JobHandler<Ctx, never> | JobOptions<Ctx, never>;

export interface JobSchedule {
  cron: string;
  job: string;
  payload?: unknown;
}

export interface JobsOptions<Ctx> {
  jobs: Record<string, JobDefinition<Ctx>>;
  schedules?: readonly JobSchedule[];
}

interface ResolvedJob<Ctx> {
  handler: JobHandler<Ctx, never>;
  maxAttempts: number;
  retryDelayMs: number;
}

export interface JobsDeclaration<Ctx> {
  has(name: string): boolean;
  maxAttempts(name: string): number;
  names: readonly string[];
  retryDelayMs(name: string): number;
  run(
    ctx: Ctx,
    name: string,
    payload: unknown,
    meta?: { attempt?: number; id?: string; scheduledAt?: Date | null },
  ): Promise<void>;
  schedules: readonly JobSchedule[];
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

function resolveJob<Ctx>(name: string, definition: JobDefinition<Ctx>): ResolvedJob<Ctx> {
  if (typeof definition === "function") {
    return { handler: definition, maxAttempts: 3, retryDelayMs: 1000 };
  }
  if (!isRecord(definition) || typeof definition.handler !== "function") {
    throw new TypeError(`job "${name}" must be a handler function or { handler, ... }`);
  }
  assertKnownKeys(definition, ["handler", "maxAttempts", "retryDelayMs"], `job "${name}"`);
  const maxAttempts = definition.maxAttempts ?? 3,
    retryDelayMs = definition.retryDelayMs ?? 1000;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 100) {
    throw new Error(`job "${name}" maxAttempts must be an integer from 1 to 100`);
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 3_600_000) {
    throw new Error(`job "${name}" retryDelayMs must be an integer from 0 to 3600000`);
  }
  return {
    handler: definition.handler,
    maxAttempts,
    retryDelayMs,
  };
}

export function defineJobs<Ctx>(options: JobsOptions<Ctx>): JobsDeclaration<Ctx> {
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
  const schedules: JobSchedule[] = [];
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
    if (!resolved.has(schedule.job)) {
      throw new Error(
        `job schedule names an undeclared job ${JSON.stringify(schedule.job)}: declared jobs are ${[...resolved.keys()].join(", ")}`,
      );
    }
    schedules.push(
      Object.freeze({
        cron: assertCronExpression(schedule.cron),
        job: schedule.job,
        ...(schedule.payload === undefined ? {} : { payload: schedule.payload }),
      }),
    );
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
  const declaration: JobsDeclaration<Ctx> = {
    has: (name: string): boolean => resolved.has(name),
    maxAttempts: (name: string): number => jobOf(name).maxAttempts,
    names: Object.freeze([...resolved.keys()]),
    retryDelayMs: (name: string): number => jobOf(name).retryDelayMs,
    async run(ctx, name, payload, meta = {}): Promise<void> {
      const job = jobOf(name);
      await job.handler(ctx, payload as never, {
        attempt: meta.attempt ?? 1,
        id: meta.id ?? crypto.randomUUID(),
        name,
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
    typeof value.has !== "function"
  ) {
    throw new TypeError(
      "kamski server declaration jobs must be the result of defineJobs({ jobs, schedules })",
    );
  }
  return value as unknown as JobsDeclaration<never>;
}

export interface EnqueueOptions {
  delayMs?: number;
  id?: string;
}

export interface JobQueue {
  enqueue(name: string, payload?: unknown, options?: EnqueueOptions): Promise<{ id: string }>;
}

export function assertEnqueueOptions(options: EnqueueOptions): { delayMs: number; id: string } {
  const delayMs = options.delayMs ?? 0;
  if (!Number.isInteger(delayMs) || delayMs < 0) {
    throw new Error("enqueue delayMs must be a non-negative integer");
  }
  if (options.id !== undefined && typeof options.id !== "string") {
    throw new TypeError("enqueue id must be a non-empty string");
  }
  if (options.id === "") {
    throw new Error("enqueue id must be a non-empty string");
  }
  return { delayMs, id: options.id ?? crypto.randomUUID() };
}

export interface DeadLetter {
  attempts: number;
  errorName: string;
  id: string;
  name: string;
  payload: unknown;
}

export interface MemoryJobQueue extends JobQueue {
  deadLetters(): readonly DeadLetter[];
  drain(): Promise<void>;
  pendingCount(): number;
}

export interface PendingJob {
  attempt: number;
  id: string;
  name: string;
  payload: unknown;
  runAt: number;
}

export type JobFailureTransition =
  | { job: PendingJob; kind: "retry" }
  | { kind: "dead"; letter: DeadLetter };

export function jobFailureTransition(
  job: PendingJob,
  outcome: { errorName: string; maxAttempts: number; now: number; retryDelayMs: number },
): JobFailureTransition {
  if (job.attempt < outcome.maxAttempts) {
    const delay = outcome.retryDelayMs * 2 ** (job.attempt - 1);
    return { job: { ...job, attempt: job.attempt + 1, runAt: outcome.now + delay }, kind: "retry" };
  }
  return {
    kind: "dead",
    letter: {
      attempts: job.attempt,
      errorName: outcome.errorName,
      id: job.id,
      name: job.name,
      payload: job.payload,
    },
  };
}

export function nextRunnableJobIndex(pending: readonly PendingJob[], now: number): number {
  return pending.findIndex((job) => job.runAt <= now);
}

export function jobQueueAccepts(pendingCount: number, maxPending: number): boolean {
  return pendingCount < maxPending;
}

export function createMemoryJobQueue<Ctx>(options: {
  concurrency?: number;
  ctx(): Ctx | Promise<Ctx>;
  jobs: JobsDeclaration<Ctx>;
  maxPending?: number;
}): MemoryJobQueue {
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
      await options.jobs.run(await options.ctx(), job.name, job.payload, {
        attempt: job.attempt,
        id: job.id,
      });
    } catch (error) {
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
      timer = setTimeout(pump, Math.max(0, nextAt - Date.now()));
      (timer as { unref?(): void }).unref?.();
    }
    notify();
  };

  return {
    deadLetters: (): readonly DeadLetter[] => [...dead],
    drain: (): Promise<void> =>
      pending.length > 0 || active > 0
        ? new Promise<void>((resolve) => {
            waiters.push(resolve);
          })
        : Promise.resolve(),
    enqueue: async (name, payload, enqueueOptions = {}): Promise<{ id: string }> => {
      if (!options.jobs.has(name)) {
        throw new Error(
          `unknown job ${JSON.stringify(name)}: declared jobs are ${options.jobs.names.join(", ")}`,
        );
      }
      const { delayMs, id } = assertEnqueueOptions(enqueueOptions);
      if (!jobQueueAccepts(pending.length, maxPending)) {
        throw new Error(
          `job queue is full with ${maxPending} pending jobs: enqueue later, or raise maxPending`,
        );
      }
      pending.push({ attempt: 1, id, name, payload, runAt: Date.now() + delayMs });
      pump();
      return { id };
    },
    pendingCount: (): number => pending.length,
  };
}
