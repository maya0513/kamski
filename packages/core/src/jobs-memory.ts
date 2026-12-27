import { assertPositiveInteger } from "./assert.ts";
import {
  claimJobEnqueue,
  existingJobDuplicate,
  settleJobDedupe,
  settleScheduledOccurrence,
} from "./job-claim.ts";
import { createMemoryJobDedupeStore } from "./job-dedupe.ts";
import { assertJobMessageSize, isJobPayloadError } from "./job-payload.ts";
import {
  assertJobProducer,
  MEMORY_JOB_DELAY_POLICY,
  resolveEnqueueOptions,
  type EnqueueResult,
  type JobProducer,
  type JobQueue,
  type OccurrenceEnqueueRequest,
  type OccurrenceEnqueueResult,
} from "./job-queue.ts";
import {
  deadLetterOf,
  jobFailureTransition,
  jobQueueAccepts,
  nextRunnableJobIndex,
  type DeadLetter,
  type PendingJob,
} from "./job-transitions.ts";
import { memoryDeadLetterRetainMs } from "./job-transport.ts";
import type { JobsDeclaration } from "./jobs.ts";

export interface MemoryJobQueue<
  Payloads extends Record<string, unknown> = Record<string, unknown>,
> extends JobProducer<Payloads> {
  deadLetters(): readonly DeadLetter[];
  drain(): Promise<void>;
  enqueueOccurrence(request: OccurrenceEnqueueRequest): Promise<OccurrenceEnqueueResult>;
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

interface MemoryQueueAcceptState<Ctx, Payloads extends Record<string, unknown>> {
  activeJobs: Set<PendingJob>;
  completedOccurrenceSet: Set<string>;
  jobs: JobsDeclaration<Ctx, Payloads>;
  maxPending: number;
  pending: PendingJob[];
  pump(): void;
  store: ReturnType<typeof createMemoryJobDedupeStore>;
}

async function acceptPendingJob<Ctx, Payloads extends Record<string, unknown>>(
  state: MemoryQueueAcceptState<Ctx, Payloads>,
  args: {
    delayMs: number;
    id: string;
    idempotencyKey: string | null;
    name: string;
    prepared: PreparedEnqueue["prepared"];
    request: PreparedEnqueue["request"];
    scheduleId: string | null;
    scheduledTime: number | null;
  },
): Promise<{ dedupeStoreKey: string | null } | { duplicate: EnqueueResult }> {
  const existing = await existingJobDuplicate(state.jobs, state.store, args.request);
  if (existing !== null) {
    return { duplicate: existing };
  }
  if (!jobQueueAccepts(state.pending.length, state.maxPending)) {
    throw new Error(
      `job queue is full with ${state.maxPending} pending jobs: enqueue later, or raise maxPending`,
    );
  }
  const claim = await claimJobEnqueue(state.jobs, state.store, args.request);
  if (claim.kind === "duplicate") {
    return { duplicate: claim.result };
  }
  state.pending.push({
    attempt: 1,
    dedupeStoreKey: claim.dedupeStoreKey,
    id: args.id,
    idempotencyKey: args.idempotencyKey,
    name: args.name,
    payload: args.prepared.payload,
    runAt: Date.now() + args.delayMs,
    scheduleId: args.scheduleId,
    scheduledTime: args.scheduledTime,
  });
  state.pump();
  return { dedupeStoreKey: claim.dedupeStoreKey };
}

async function enqueueOccurrence<Ctx, Payloads extends Record<string, unknown>>(
  state: MemoryQueueAcceptState<Ctx, Payloads>,
  request: OccurrenceEnqueueRequest,
): Promise<OccurrenceEnqueueResult> {
  const preparedEnqueue = prepareEnqueue({
    enqueueOptions: {
      id: request.occurrenceId,
      ...(request.idempotencyKey === null ? {} : { idempotencyKey: request.idempotencyKey }),
    },
    jobs: state.jobs,
    name: request.name,
    payload: request.payload,
  });
  const inFlight = [...state.pending, ...state.activeJobs];
  if (
    state.completedOccurrenceSet.has(request.occurrenceId) ||
    inFlight.some((job) => job.id === request.occurrenceId && job.scheduleId !== null)
  ) {
    return { id: request.occurrenceId, kind: "duplicate" };
  }
  if (request.overlap === "skip" && inFlight.some((job) => job.scheduleId === request.scheduleId)) {
    return { id: request.occurrenceId, kind: "skipped-overlap" };
  }
  const accepted = await acceptPendingJob(state, {
    ...preparedEnqueue,
    name: request.name,
    scheduleId: request.scheduleId,
    scheduledTime: request.scheduledTime,
  });
  return "duplicate" in accepted
    ? { id: request.occurrenceId, kind: "duplicate" }
    : { id: request.occurrenceId, kind: "enqueued" };
}

async function settleMemoryJob<Ctx, Payloads extends Record<string, unknown>>(args: {
  completedOccurrences: string[];
  completedOccurrenceSet: Set<string>;
  job: PendingJob;
  jobs: JobsDeclaration<Ctx, Payloads>;
  outcome: "completed" | "dead";
  store: ReturnType<typeof createMemoryJobDedupeStore>;
}): Promise<void> {
  const { job, outcome } = args;
  await settleJobDedupe({
    dedupeStoreKey: job.dedupeStoreKey,
    id: job.id,
    jobs: args.jobs,
    name: job.name,
    outcome,
    store: args.store,
  });
  if (job.scheduleId !== null) {
    if (outcome === "completed") {
      args.completedOccurrences.push(job.id);
      args.completedOccurrenceSet.add(job.id);
      if (args.completedOccurrences.length > 4096) {
        const evicted = args.completedOccurrences.shift() as string;
        args.completedOccurrenceSet.delete(evicted);
      }
    }
    await settleScheduledOccurrence({
      jobName: job.name,
      jobs: args.jobs,
      occurrenceId: job.id,
      outcome,
      scheduleId: job.scheduleId,
    });
  }
}

function createDeadLetterStore(retainMs: number): {
  letters(): readonly DeadLetter[];
  push(letter: DeadLetter): void;
} {
  const dead: { expiresAt: number; letter: DeadLetter }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const prune = (now: number): void => {
    for (let index = dead.length - 1; index >= 0; index -= 1) {
      if ((dead[index] as { expiresAt: number }).expiresAt <= now) {
        dead.splice(index, 1);
      }
    }
  };
  const schedule = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (dead.length === 0) {
      return;
    }
    const nextAt = Math.min(...dead.map((entry) => entry.expiresAt)),
      waitMs = Math.min(Math.max(0, nextAt - Date.now()), 2_147_483_647);
    timer = setTimeout(() => {
      timer = null;
      prune(Date.now());
      schedule();
    }, waitMs);
    (timer as { unref?(): void }).unref?.();
  };
  return {
    letters: (): readonly DeadLetter[] => {
      prune(Date.now());
      schedule();
      return dead.map((entry) => entry.letter);
    },
    push: (letter: DeadLetter): void => {
      prune(Date.now());
      dead.push({ expiresAt: Date.parse(letter.deadAt) + retainMs, letter });
      schedule();
    },
  };
}

export function createMemoryJobQueue<Ctx, Payloads extends Record<string, unknown>>(options: {
  concurrency?: number;
  ctx(): Ctx | Promise<Ctx>;
  deadLetterRetainMs?: number;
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
    deadLetters = createDeadLetterStore(
      memoryDeadLetterRetainMs(options.jobs.queue, options.deadLetterRetainMs),
    ),
    waiters: (() => void)[] = [],
    activeJobs = new Set<PendingJob>(),
    completedOccurrences: string[] = [],
    completedOccurrenceSet = new Set<string>();
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const notify = (): void => {
    if (pending.length === 0 && active === 0) {
      for (const waiter of waiters.splice(0)) {
        waiter();
      }
    }
  };

  const settle = async (job: PendingJob, outcome: "completed" | "dead"): Promise<void> =>
    settleMemoryJob({
      completedOccurrences,
      completedOccurrenceSet,
      job,
      jobs: options.jobs,
      outcome,
      store,
    });

  const processJob = async (job: PendingJob): Promise<void> => {
    activeJobs.add(job);
    try {
      await options.jobs.run(await options.ctx(), job.name, job.payload as never, {
        attempt: job.attempt,
        id: job.id,
        idempotencyKey: job.idempotencyKey,
        scheduleId: job.scheduleId,
        scheduledAt: job.scheduledTime === null ? null : new Date(job.scheduledTime),
      });
      await settle(job, "completed");
    } catch (error) {
      if (isJobPayloadError(error)) {
        deadLetters.push(deadLetterOf(job, error.name, Date.now()));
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
          deadLetters.push(transition.letter);
          await settle(job, "dead");
        }
      }
    } finally {
      active -= 1;
      activeJobs.delete(job);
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

  const acceptState: MemoryQueueAcceptState<Ctx, Payloads> = {
    activeJobs,
    completedOccurrenceSet,
    jobs: options.jobs,
    maxPending,
    pending,
    pump,
    store,
  };

  const producer: MemoryJobQueue<Payloads> = {
    deadLetters: (): readonly DeadLetter[] => deadLetters.letters(),
    delayPolicy: MEMORY_JOB_DELAY_POLICY,
    drain: async (): Promise<void> =>
      pending.length > 0 || active > 0
        ? new Promise<void>((resolve) => {
            waiters.push(resolve);
          })
        : Promise.resolve(),
    enqueue: async (name, payload, enqueueOptions = {}): Promise<EnqueueResult> => {
      const jobName = name as string,
        preparedEnqueue = prepareEnqueue({
          enqueueOptions,
          jobs: options.jobs,
          name: jobName,
          payload,
        }),
        accepted = await acceptPendingJob(acceptState, {
          ...preparedEnqueue,
          name: jobName,
          scheduleId: null,
          scheduledTime: null,
        });
      return "duplicate" in accepted
        ? accepted.duplicate
        : { effectiveDelayMs: preparedEnqueue.delayMs, id: preparedEnqueue.id, kind: "enqueued" };
    },
    enqueueOccurrence: async (
      request: OccurrenceEnqueueRequest,
    ): Promise<OccurrenceEnqueueResult> => enqueueOccurrence(acceptState, request),
    pendingCount: (): number => pending.length,
  };
  return assertJobProducer<Payloads>(
    producer,
    "createMemoryJobQueue return value",
  ) as MemoryJobQueue<Payloads>;
}
