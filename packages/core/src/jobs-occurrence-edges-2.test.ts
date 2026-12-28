import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { releaseScheduledClaims, settleJobDedupe } from "./job-claim.ts";
import { claimInProcessOccurrence, settleInProcessOccurrence } from "./job-occurrence.ts";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  fireScheduledOccurrence,
  type JobDedupeStore,
} from "./jobs.ts";

interface Ctx {
  done: string[];
  jobQueue?: unknown;
}

const at = new Date("2026-12-15T11:00:00Z");

function scheduleOf(jobs: { schedules: readonly unknown[] }) {
  return jobs.schedules[0] as never;
}

const plainJobs = () =>
  defineJobs({
    jobs: { tick: { handler: () => {}, payload: v.null() } },
    schedules: [{ cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" }],
  });

describe("plain queue occurrence edges", () => {
  it("reports a duplicate from a plain queue and remembers the occurrence", async () => {
    const jobs = plainJobs();
    const queue = {
      delayPolicy: { maxDelayMs: 0, rounding: "exact" as const },
      enqueue: async () => ({ id: "x", idempotencyKey: "k", kind: "duplicate" as const }),
    };
    const ctx = { done: [], jobQueue: queue };
    await expect(
      fireScheduledOccurrence({ ctx, jobs, schedule: scheduleOf(jobs), scheduledAt: at }),
    ).resolves.toMatchObject({ kind: "duplicate" });
    await expect(
      fireScheduledOccurrence({ ctx, jobs, schedule: scheduleOf(jobs), scheduledAt: at }),
    ).resolves.toMatchObject({ kind: "duplicate" });
  });

  it("releases the in-process claim when a plain queue throws", async () => {
    const jobs = plainJobs();
    let calls = 0;
    const queue = {
      delayPolicy: { maxDelayMs: 0, rounding: "exact" as const },
      enqueue: async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error("queue unavailable");
        }
        return { effectiveDelayMs: 0, id: "x", kind: "enqueued" as const };
      },
    };
    const ctx = { done: [], jobQueue: queue };
    await expect(
      fireScheduledOccurrence({ ctx, jobs, schedule: scheduleOf(jobs), scheduledAt: at }),
    ).rejects.toThrow("queue unavailable");
    await expect(
      fireScheduledOccurrence({ ctx, jobs, schedule: scheduleOf(jobs), scheduledAt: at }),
    ).resolves.toMatchObject({ kind: "enqueued" });
  });

  it("runs a direct schedule for a job without idempotency", async () => {
    const done: string[] = [];
    const jobs = defineJobs({
      jobs: {
        tick: {
          handler: () => {
            done.push("ran");
          },
          payload: v.null(),
        },
      },
      schedules: [
        {
          cron: "0 * * * *",
          delivery: "direct",
          id: "hourly",
          job: "tick",
          payload: null,
          timeZone: "UTC",
        },
      ],
    });
    await expect(
      fireScheduledOccurrence({ ctx: { done }, jobs, schedule: scheduleOf(jobs), scheduledAt: at }),
    ).resolves.toMatchObject({ kind: "ran" });
    expect(done).toEqual(["ran"]);
  });
});

const idempotentJobs = (dedupeStore?: JobDedupeStore) =>
  defineJobs({
    ...(dedupeStore === undefined ? {} : { dedupeStore }),
    jobs: {
      send: {
        handler: () => {},
        idempotency: {
          onPayloadMismatch: "reject" as const,
          retainCompletedMs: 60_000,
          retainPendingMs: 60_000,
          scope: "job" as const,
        },
        payload: v.null(),
      },
      tick: { handler: () => {}, payload: v.null() },
    },
    schedules: [{ cron: "0 * * * *", id: "hourly", job: "send", payload: null, timeZone: "UTC" }],
  });

async function settleDuplicateOccurrence(store: JobDedupeStore | undefined): Promise<void> {
  const jobs = idempotentJobs(store);
  const queue = createMemoryJobQueue({ ctx: () => ({ done: [] }), jobs });
  const occurrenceId = `hourly@${at.toISOString()}`;
  await queue.enqueue("send", null, { delayMs: 60_000, idempotencyKey: occurrenceId });
  await expect(
    queue.enqueueOccurrence({
      idempotencyKey: occurrenceId,
      job: "send",
      occurrenceId,
      payload: null,
      schedule: scheduleOf(jobs),
      scheduledAt: at,
    }),
  ).resolves.toEqual({ kind: "duplicate" });
}

async function fullOccurrence(store: JobDedupeStore | undefined): Promise<void> {
  const jobs = idempotentJobs(store);
  const queue = createMemoryJobQueue({ ctx: () => ({ done: [] }), jobs, maxPending: 1 });
  await queue.enqueue("tick", null, { delayMs: 60_000 });
  const occurrenceId = `hourly@${at.toISOString()}`;
  await expect(
    queue.enqueueOccurrence({
      idempotencyKey: occurrenceId,
      job: "send",
      occurrenceId,
      payload: null,
      schedule: scheduleOf(jobs),
      scheduledAt: at,
    }),
  ).rejects.toThrow("memory job queue is full");
}

describe("memory queue occurrence edges", () => {
  it("settles a duplicate occurrence in process and through a store", async () => {
    await settleDuplicateOccurrence(undefined);
    await settleDuplicateOccurrence(createMemoryJobDedupeStore());
  });

  it("releases occurrence claims when the memory queue is full", async () => {
    await fullOccurrence(undefined);
    await fullOccurrence(createMemoryJobDedupeStore());
  });
});

describe("claim settlement without a store", () => {
  it("settles nothing when no dedupe store is declared", async () => {
    const jobs = defineJobs({ jobs: { tick: { handler: () => {}, payload: v.null() } } });
    await releaseScheduledClaims(jobs, {
      activeKey: "active",
      occurrenceId: "occ",
      occurrenceKey: "occurrence",
    });
    await settleJobDedupe({
      dedupeStoreKey: null,
      id: "job",
      jobs,
      name: "tick",
      outcome: "completed",
      store: null,
    });
    const store = createMemoryJobDedupeStore();
    await store.claim("k", { expiresAt: 1000, fingerprint: "fp", id: "job" }, 0);
    await settleJobDedupe({
      dedupeStoreKey: "k",
      id: "job",
      jobs,
      name: "tick",
      outcome: "completed",
      store,
    });
    await expect(store.peek("k", Date.now())).resolves.toBeNull();
  });
});

describe("in-process occurrence retention", () => {
  it("evicts completed occurrences past the bound without dropping claimed ones", () => {
    const owner = {};
    const jobs = defineJobs({
      jobs: { tick: { handler: () => {}, payload: v.null() } },
      schedules: [{ cron: "0 * * * *", id: "hourly", job: "tick", payload: null, timeZone: "UTC" }],
    });
    const schedule = jobs.schedules[0] as never;
    expect(claimInProcessOccurrence(owner, schedule, "claimed")).toBe("claimed");
    for (let index = 0; index < 4097; index += 1) {
      settleInProcessOccurrence(owner, "hourly", `occ-${index}`, "completed");
    }
    expect(claimInProcessOccurrence(owner, schedule, "claimed")).toBe("duplicate");
    expect(claimInProcessOccurrence(owner, schedule, "occ-0")).toBe("claimed");
  });
});

describe("direct idempotent schedule", () => {
  it("passes the occurrence id as the idempotency key", async () => {
    const keys: (string | null)[] = [];
    const jobs = defineJobs({
      dedupeStore: createMemoryJobDedupeStore(),
      jobs: {
        tick: {
          handler: (_ctx: Ctx, _payload, job) => {
            keys.push(job.idempotencyKey);
          },
          idempotency: {
            onPayloadMismatch: "reject" as const,
            retainCompletedMs: 60_000,
            retainPendingMs: 60_000,
            scope: "job" as const,
          },
          payload: v.null(),
        },
      },
      schedules: [
        {
          cron: "0 * * * *",
          delivery: "direct",
          id: "hourly",
          job: "tick",
          payload: null,
          timeZone: "UTC",
        },
      ],
    });
    await fireScheduledOccurrence({
      ctx: { done: [] },
      jobs,
      schedule: scheduleOf(jobs),
      scheduledAt: at,
    });
    expect(keys).toEqual([`hourly@${at.toISOString()}`]);
  });
});
