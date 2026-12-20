import { assertPositiveInteger } from "./assert.ts";
import { claimJobEnqueue, existingJobDuplicate, settleJobDedupe } from "./job-claim.ts";
import { createMemoryJobDedupeStore } from "./job-dedupe.ts";
import { assertJobMessageSize, isJobPayloadError } from "./job-payload.ts";
import {
  MEMORY_JOB_DELAY_POLICY,
  resolveEnqueueOptions,
  type EnqueueResult,
  type JobQueue,
} from "./job-queue.ts";
import {
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
  type DeadLetter,
  type PendingJob,
} from "./job-transitions.ts";
import type { JobsDeclaration } from "./jobs.ts";

export interface MemoryJobQueue<
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> extends JobQueue<Payloads> {
  deadLetters(): readonly DeadLetter[];
  drain(): Promise<void>;
  pendingCount(): number;
}

interface PreparedEnqueue {
  delayMs: number;
  id: string;
  idempotencyKey: string | null;
  prepared: ReturnType<JobsDeclaration<never>["preparePayload"]>;
  request: {
    id: string;
    idempotencyKey: string | null;
    name: string;
    now: number;
    prepared: ReturnType<JobsDeclaration<never>["preparePayload"]>;
  };
}

function prepareEnqueue<Ctx, Payloads extends Record<string, unknown>>(args: {
  enqueueOptions: Parameters<JobQueue<Payloads>["enqueue"]>[2];
  jobs: JobsDeclaration<Ctx, Payloads>;
  name: string;
  payload: unknown;
}): PreparedEnqueue {
  const prepared = args.jobs.preparePayload(args.name, args.payload),
    { delayMs, id, idempotencyKey } = resolveEnqueueOptions(
      args.enqueueOptions as Parameters<JobQueue<Payloads>["enqueue"]>[2] & object,
      MEMORY_JOB_DELAY_POLICY,
    );
  assertJobMessageSize(args.name, {
    id,
    ...(idempotencyKey === null ? {} : { idempotencyKey }),
    name: args.name,
    payload: prepared.payload,
  });
  return {
    delayMs,
    id,
    idempotencyKey,
    prepared,
    request: { id, idempotencyKey, name: args.name, now: Date.now(), prepared },
  };
}

export function createMemoryJobQueue<Ctx, Payloads extends Record<string, unknown>>(options: {
  concurrency?: number;
  ctx(): Ctx | Promise<Ctx>;
  jobs: JobsDeclaration<Ctx, Payloads>;
  maxPending?: number;
}): MemoryJobQueue<Payloads> {
  const concurrency = options.concurrency ?? 1,
    maxPending = options.maxPending ?? 10_000,
    store = createMemoryJobDedupeStore();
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

  const settle = async (job: PendingJob, outcome: "completed" | "dead"): Promise<void> => {
    await settleJobDedupe({
      dedupeStoreKey: job.dedupeStoreKey,
      id: job.id,
      jobs: options.jobs,
      name: job.name,
      outcome,
      store,
    });
  };

  const processJob = async (job: PendingJob): Promise<void> => {
    try {
      await options.jobs.run(await options.ctx(), job.name, job.payload as never, {
        attempt: job.attempt,
        id: job.id,
        idempotencyKey: job.idempotencyKey,
      });
      await settle(job, "completed");
    } catch (error) {
      if (isJobPayloadError(error)) {
        dead.push({
          attempts: job.attempt,
          errorName: error.name,
          id: job.id,
          idempotencyKey: job.idempotencyKey,
          name: job.name,
          payload: job.payload,
        });
        await settle(job, "dead");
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
          await settle(job, "dead");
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
    drain: async (): Promise<void> =>
      pending.length > 0 || active > 0
        ? new Promise<void>((resolve) => {
            waiters.push(resolve);
          })
        : Promise.resolve(),
    enqueue: async (name, payload, enqueueOptions = {}): Promise<EnqueueResult> => {
      const jobName = name as string,
        { delayMs, id, idempotencyKey, prepared, request } = prepareEnqueue({
          enqueueOptions,
          jobs: options.jobs,
          name: jobName,
          payload,
        }),
        existing = await existingJobDuplicate(options.jobs, store, request);
      if (existing !== null) {
        return existing;
      }
      if (!jobQueueAccepts(pending.length, maxPending)) {
        throw new Error(
          `job queue is full with ${maxPending} pending jobs: enqueue later, or raise maxPending`,
        );
      }
      const claim = await claimJobEnqueue(options.jobs, store, request);
      if (claim.kind === "duplicate") {
        return claim.result;
      }
      pending.push({
        attempt: 1,
        dedupeStoreKey: claim.dedupeStoreKey,
        id,
        idempotencyKey,
        name: jobName,
        payload: prepared.payload,
        runAt: Date.now() + delayMs,
      });
      pump();
      return { effectiveDelayMs: delayMs, id, kind: "enqueued" };
    },
    pendingCount: (): number => pending.length,
  };
}
