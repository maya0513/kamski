import { describe, expect, it, vi } from "vitest";
import { MEMORY_JOB_DELAY_POLICY } from "@kamski-js/backend";
import type { MailOutboxMessage } from "@kamski-js/stores";
import config from "../kamski.config.ts";
import { returnLoan, type Loan } from "../server/circulation.ts";
import { jobs } from "../server/jobs.ts";
import {
  deliverOverdueNotices,
  noticeCounts,
  overdueNoticeMessage,
  overdueNoticeViews,
  planOverdueNotices,
  type OverdueNotice,
  type OverdueNoticeRecord,
} from "../server/notifications.ts";
import { call, FIXED_TODAY, logIn, makeApp, type TestApp } from "./test-helpers.ts";

const FIXED_NOW = Date.parse(`${FIXED_TODAY}T00:00:00Z`);

function plan(app: TestApp, today: string = FIXED_TODAY): Promise<OverdueNoticeRecord[]> {
  return planOverdueNotices(
    app.ctx.outbox,
    app.ctx.notices,
    app.ctx.circulation,
    app.ctx.books,
    app.ctx.users,
    today,
  );
}

async function onlyNotice(app: TestApp): Promise<OverdueNotice> {
  const notices = await overdueNoticeViews(
      app.ctx.outbox,
      app.ctx.notices,
      app.ctx.circulation,
      app.ctx.books,
    ),
    notice = notices[0];
  if (notice === undefined || notices.length !== 1) {
    throw new Error("expected exactly one outbox entry");
  }
  return notice;
}

async function waitForStatus(app: TestApp, status: string): Promise<void> {
  await app.jobs.drain();
  expect((await onlyNotice(app)).status).toBe(status);
}

function deliver(app: TestApp, send: (mail: MailOutboxMessage) => Promise<void>, now = FIXED_NOW) {
  return deliverOverdueNotices(app.ctx.outbox, app.ctx.circulation, send, FIXED_TODAY, now);
}

describe("overdue notice planning", () => {
  it("records one pending notice for the seeded overdue loan, once per due date", async () => {
    const app = makeApp();
    const queued = await plan(app);
    expect(queued).toHaveLength(1);
    expect(await onlyNotice(app)).toEqual({
      attempts: 0,
      bookSlug: "the-last-ferry",
      bookTitle: "The Last Ferry",
      createdOn: "2026-12-13",
      daysOverdue: 6,
      dueAt: "2026-12-07",
      email: "mina@library.example",
      fineYen: 120,
      id: "overdue-loan-1-2026-12-07",
      lastError: null,
      loanId: "loan-1",
      sentOn: null,
      status: "pending",
      userId: "u-mina",
    });
    expect(await plan(app)).toEqual(queued);
    expect(await plan(app, "2026-12-14")).toEqual(queued);
    expect(app.ctx.notices).toHaveLength(1);
    expect(await app.ctx.outbox.list()).toHaveLength(1);
  });

  it("skips current, returned, and unknown-member loans and falls back to the slug", async () => {
    const app = makeApp();
    const loans = app.ctx.circulation.loans;
    (loans[0] as Loan).bookSlug = "gone";
    (loans[1] as Loan).dueAt = "2026-12-01";
    (loans[1] as Loan).userId = "u-ghost";
    const queued = await plan(app);
    expect(queued).toHaveLength(1);
    expect((await onlyNotice(app)).bookTitle).toBe("gone");
  });

  it("cancels an unsent notice when the loan is returned before delivery", async () => {
    const app = makeApp();
    await plan(app);
    const returned = returnLoan(
      app.ctx.circulation,
      { role: "member", userId: "u-mina" },
      "loan-1",
      FIXED_TODAY,
    );
    expect(returned.ok).toBe(true);
    expect(await plan(app)).toEqual([]);
    expect((await onlyNotice(app)).status).toBe("cancelled");
    expect(await plan(app)).toEqual([]);
  });

  it("cancels the old notice and records a new one when the due date moves", async () => {
    const app = makeApp();
    await plan(app);
    (app.ctx.circulation.loans[0] as Loan).dueAt = "2026-12-01";
    const queued = await plan(app);
    const notices = await overdueNoticeViews(
      app.ctx.outbox,
      app.ctx.notices,
      app.ctx.circulation,
      app.ctx.books,
    );
    expect(notices.map((notice) => notice.status)).toEqual(["cancelled", "pending"]);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.id).toBe("overdue-loan-1-2026-12-01");
    expect(queued[0]?.daysOverdue).toBe(12);
    expect(queued[0]?.fineYen).toBe(240);
  });

  it("counts notices by status", async () => {
    const app = makeApp();
    await plan(app);
    const base = await onlyNotice(app),
      notices: OverdueNotice[] = [
        { ...base, id: "a", status: "pending" },
        { ...base, id: "b", status: "failed" },
        { ...base, id: "c", status: "sent" },
        { ...base, id: "d", status: "cancelled" },
        { ...base, id: "e", status: "sent" },
      ];
    expect(noticeCounts(notices)).toEqual({ cancelled: 1, failed: 1, pending: 1, sent: 2 });
    expect(noticeCounts([])).toEqual({
      cancelled: 0,
      failed: 0,
      pending: 0,
      sent: 0,
    });
  });

  it("recovers pending and sent outbox entries when the notice records are gone", async () => {
    const app = makeApp();
    await plan(app);
    const mina = app.ctx.users.find((user) => user.id === "u-mina");
    if (mina === undefined) {
      throw new Error("expected the seeded member");
    }
    mina.email = "mina-new@library.example";
    app.ctx.notices.length = 0;
    expect(await onlyNotice(app)).toMatchObject({
      createdOn: FIXED_TODAY,
      daysOverdue: 6,
      email: "mina@library.example",
      fineYen: 120,
      status: "pending",
    });
    expect(await plan(app, "2026-12-14")).toHaveLength(1);
    expect(app.ctx.notices[0]?.createdOn).toBe(FIXED_TODAY);
    expect(await deliver(app, async () => {})).toMatchObject({ attempted: 1, sent: 1 });
    app.ctx.notices.length = 0;
    expect(await plan(app, "2026-12-14")).toEqual([]);
    expect(await onlyNotice(app)).toMatchObject({
      createdOn: FIXED_TODAY,
      daysOverdue: 6,
      email: "mina@library.example",
      fineYen: 120,
      status: "sent",
    });
  });

  it("requeues a dead outbox entry when the notice records are gone", async () => {
    const app = makeApp();
    await plan(app);
    const fail = async (): Promise<void> => {
      throw new Error("mailbox unavailable");
    };
    await deliver(app, fail);
    await deliver(app, fail, FIXED_NOW + 500);
    expect(await deliver(app, fail, FIXED_NOW + 1000)).toMatchObject({ dead: 1 });
    app.ctx.notices.length = 0;
    expect(await plan(app, "2026-12-14")).toHaveLength(1);
    expect(await onlyNotice(app)).toMatchObject({ attempts: 3, status: "pending" });
    expect(await deliver(app, async () => {}, FIXED_NOW + 86_400_000)).toMatchObject({
      attempted: 1,
      sent: 1,
    });
    expect(await onlyNotice(app)).toMatchObject({ attempts: 4, status: "sent" });
  });

  it("rejects a persisted outbox entry with no matching loan", async () => {
    const app = makeApp();
    await app.ctx.outbox.insertIfAbsent(
      {
        body: "Hello",
        idempotencyKey: "overdue-loan-ghost-2026-12-01",
        recipient: "ghost@library.example",
        subject: "Overdue: Ghost",
      },
      FIXED_NOW,
    );
    await expect(
      overdueNoticeViews(app.ctx.outbox, app.ctx.notices, app.ctx.circulation, app.ctx.books),
    ).rejects.toThrow("overdue notice overdue-loan-ghost-2026-12-01 has no matching loan");
  });
});

describe("overdue notice delivery", () => {
  it("sends the composed message once and marks the notice sent", async () => {
    const app = makeApp();
    await plan(app);
    const sent: MailOutboxMessage[] = [];
    const send = vi.fn(async (message: MailOutboxMessage) => {
      sent.push(message);
    });
    expect(await deliver(app, send)).toMatchObject({ attempted: 1, sent: 1 });
    expect(await deliver(app, send)).toMatchObject({ attempted: 0, sent: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      {
        body:
          "Hello,\n\n" +
          '"The Last Ferry" was due on 2026-12-07 and is now 6 days overdue.\n' +
          "The fine so far is ¥120. Please return it to Maple Street Library.\n",
        idempotencyKey: "overdue-loan-1-2026-12-07",
        recipient: "mina@library.example",
        subject: "Overdue: The Last Ferry",
      },
    ]);
    const notice = await onlyNotice(app);
    expect(notice.status).toBe("sent");
    expect(notice.attempts).toBe(1);
    expect(notice.sentOn).toBe(FIXED_TODAY);
    expect(notice.lastError).toBeNull();
    expect((await app.ctx.outbox.list())[0]?.body).toBeNull();
    expect(await plan(app)).toEqual([]);
  });

  it("uses the singular for a loan one day overdue", async () => {
    const app = makeApp();
    (app.ctx.circulation.loans[0] as Loan).dueAt = "2026-12-12";
    await plan(app);
    const record = app.ctx.notices[0] as OverdueNoticeRecord;
    expect(overdueNoticeMessage(record).body).toContain("is now 1 day overdue");
  });

  it("records a failed attempt with backoff and succeeds on the next attempt", async () => {
    const app = makeApp();
    await plan(app);
    let calls = 0;
    const send = async (): Promise<void> => {
      calls += 1;
      if (calls === 1) {
        throw new Error("mailbox unavailable");
      }
    };
    expect(await deliver(app, send)).toMatchObject({ attempted: 1, failed: 1 });
    let notice = await onlyNotice(app);
    expect(notice.status).toBe("pending");
    expect(notice.attempts).toBe(1);
    expect(notice.lastError).toBe("mailbox unavailable");
    expect(await plan(app)).toHaveLength(1);
    expect(await deliver(app, send, FIXED_NOW + 499)).toMatchObject({ attempted: 0 });
    expect(await deliver(app, send, FIXED_NOW + 500)).toMatchObject({ attempted: 1, sent: 1 });
    notice = await onlyNotice(app);
    expect(notice.status).toBe("sent");
    expect(notice.attempts).toBe(2);
    expect(notice.lastError).toBeNull();
  });

  it("records non-Error failures as text and dead-letters after the attempt budget", async () => {
    const app = makeApp();
    await plan(app);
    const send = async (): Promise<void> => {
      throw "smtp down";
    };
    await deliver(app, send);
    expect((await onlyNotice(app)).lastError).toBe("smtp down");
    await deliver(app, send, FIXED_NOW + 500);
    expect(await deliver(app, send, FIXED_NOW + 1000)).toMatchObject({ dead: 1 });
    const notice = await onlyNotice(app);
    expect(notice.status).toBe("failed");
    expect(notice.attempts).toBe(3);
    expect(await plan(app)).toHaveLength(1);
    expect((await onlyNotice(app)).status).toBe("pending");
  });

  it("never sends for a returned loan and rejects an unknown notice job", async () => {
    const app = makeApp();
    await plan(app);
    const send = vi.fn(async () => {});
    returnLoan(app.ctx.circulation, { role: "member", userId: "u-mina" }, "loan-1", FIXED_TODAY);
    expect(await deliver(app, send)).toMatchObject({ attempted: 1, cancelled: 1 });
    expect(await deliver(app, send)).toMatchObject({ attempted: 0 });
    expect(send).not.toHaveBeenCalled();
    const notice = await onlyNotice(app);
    expect(notice.status).toBe("cancelled");
    expect(notice.attempts).toBe(1);
    await expect(
      jobs.run(app.ctx, "sendOverdueNotice", { noticeId: "overdue-nope" }),
    ).rejects.toThrow("overdue notice overdue-nope is not in the outbox");
  });
});

describe("overdue notice jobs", () => {
  it("declares a daily UTC schedule and a retry policy", () => {
    expect(jobs.names).toEqual(["queueOverdueNotices", "sendOverdueNotice"]);
    expect(jobs.schedules).toEqual([
      {
        catchUp: "latest",
        cron: "0 9 * * *",
        delivery: "enqueue",
        id: "daily-overdue-notices",
        job: "queueOverdueNotices",
        overlap: "skip",
        payload: null,
        timeZone: "UTC",
      },
    ]);
    expect(jobs.queue.node.transport).toBe("custom");
    expect(jobs.queue.workers).toMatchObject({ binding: "JOBS", transport: "cloudflare" });
    expect(config.cloudflare?.queueBindings).toBeUndefined();
    expect(jobs.maxAttempts("sendOverdueNotice")).toBe(3);
    expect(jobs.retryDelayMs("sendOverdueNotice")).toBe(500);
  });

  it("queues and delivers through the ctx job queue, once across reruns", async () => {
    const app = makeApp();
    await jobs.run(app.ctx, "queueOverdueNotices", null, {
      scheduledAt: new Date("2026-12-13T09:00:00Z"),
    });
    await waitForStatus(app, "sent");
    expect(app.ctx.sentMessages).toHaveLength(1);
    expect(app.ctx.sentMessages[0]?.to).toBe("mina@library.example");
    await jobs.run(app.ctx, "queueOverdueNotices", null);
    expect(app.ctx.notices).toHaveLength(1);
    expect(app.ctx.sentMessages).toHaveLength(1);
    expect((await onlyNotice(app)).attempts).toBe(1);
  });

  it("delivers from the persisted outbox when the notice records are gone", async () => {
    const app = makeApp();
    const queued = await plan(app);
    app.ctx.notices.length = 0;
    await jobs.run(app.ctx, "sendOverdueNotice", { noticeId: queued[0]?.id as string });
    expect(app.ctx.sentMessages).toHaveLength(1);
    expect((await onlyNotice(app)).status).toBe("sent");
  });

  it("retries delivery through the queue after a transient failure", async () => {
    const app = makeApp();
    let calls = 0;
    app.ctx.sendNotice = async (message) => {
      calls += 1;
      if (calls === 1) {
        throw new Error("mailbox unavailable");
      }
      app.ctx.sentMessages.push({
        body: message.body,
        subject: message.subject,
        to: message.recipient,
      });
    };
    await app.ctx.jobQueue.enqueue("queueOverdueNotices", null);
    await waitForStatus(app, "sent");
    expect(calls).toBe(2);
    expect((await onlyNotice(app)).attempts).toBe(2);
    expect(app.ctx.sentMessages).toHaveLength(1);
  });

  it("dead-letters after three attempts and retries the failed notice on the next run", async () => {
    const app = makeApp();
    app.ctx.sendNotice = async () => {
      throw new Error("mailbox unavailable");
    };
    await jobs.run(app.ctx, "queueOverdueNotices", null);
    await app.jobs.drain();
    const notice = await onlyNotice(app);
    expect(notice.status).toBe("failed");
    expect(notice.attempts).toBe(3);
    expect(app.jobs.deadLetters()).toEqual([
      {
        attempts: 3,
        deadAt: expect.any(String),
        errorName: "Error",
        id: expect.any(String),
        idempotencyKey: notice.id,
        name: "sendOverdueNotice",
        payload: { noticeId: notice.id },
        scheduleId: null,
        scheduledAt: null,
      },
    ]);
    app.ctx.sendNotice = async (message) => {
      app.ctx.sentMessages.push({
        body: message.body,
        subject: message.subject,
        to: message.recipient,
      });
    };
    await jobs.run(app.ctx, "queueOverdueNotices", null);
    await app.jobs.drain();
    const retried = await onlyNotice(app);
    expect(retried.status).toBe("sent");
    expect(retried.attempts).toBe(4);
    expect(app.ctx.notices).toHaveLength(1);
    expect(app.ctx.sentMessages).toHaveLength(1);
  });

  it("keeps the pending notice when enqueueing fails", async () => {
    const app = makeApp();
    app.ctx.jobQueue = {
      delayPolicy: MEMORY_JOB_DELAY_POLICY,
      enqueue: async () => {
        throw new Error("queue unavailable");
      },
    };
    await expect(jobs.run(app.ctx, "queueOverdueNotices", null)).rejects.toThrow(
      "queue unavailable",
    );
    const notice = await onlyNotice(app);
    expect(notice.status).toBe("pending");
    expect(notice.attempts).toBe(0);
  });

  it("rejects delivery payloads that do not match the declared schema", async () => {
    const app = makeApp();
    await expect(jobs.run(app.ctx, "sendOverdueNotice", {} as never)).rejects.toThrow(
      "does not match its declared schema",
    );
    await expect(jobs.run(app.ctx, "sendOverdueNotice", null as never)).rejects.toThrow(
      "does not match its declared schema",
    );
    await expect(jobs.run(app.ctx, "sendOverdueNotice", { noticeId: "" })).rejects.toThrow(
      "does not match its declared schema",
    );
  });
});

describe("overdue notices endpoint", () => {
  it("lets a librarian queue notices and shows the outbox on the desk", async () => {
    const app = makeApp();
    const anonymous = await call(app, "POST", "/api/desk/overdue-notices");
    expect(anonymous.status).toBe(401);
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const member = await call(app, "POST", "/api/desk/overdue-notices", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(member.status).toBe(403);
    const librarian = await logIn(app, "librarian@library.example", "quiet-stacks");
    const queued = await call(app, "POST", "/api/desk/overdue-notices", {
      cookie: librarian.cookie,
      csrf: librarian.csrf,
    });
    expect(queued.status).toBe(200);
    const body = (await queued.json()) as { id: string; job: string };
    expect(body.job).toBe("queueOverdueNotices");
    expect(body.id).toBeTruthy();
    await waitForStatus(app, "sent");
    const desk = (await (
      await call(app, "GET", "/api/desk", { cookie: librarian.cookie })
    ).json()) as {
      cancelledNotices: number;
      failedNotices: number;
      notices: OverdueNotice[];
      pendingNotices: number;
      sentNotices: number;
    };
    expect(desk.pendingNotices).toBe(0);
    expect(desk.failedNotices).toBe(0);
    expect(desk.sentNotices).toBe(1);
    expect(desk.cancelledNotices).toBe(0);
    expect(desk.notices).toHaveLength(1);
    expect(desk.notices[0]).toMatchObject({
      attempts: 1,
      email: "mina@library.example",
      status: "sent",
    });
    const again = await call(app, "POST", "/api/desk/overdue-notices", {
      cookie: librarian.cookie,
      csrf: librarian.csrf,
    });
    expect(again.status).toBe(200);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(app.ctx.notices).toHaveLength(1);
    expect(app.ctx.sentMessages).toHaveLength(1);
  });
});

describe("custom node transport and notice stagger", () => {
  it("builds a working memory queue from the declared producer", async () => {
    const app = makeApp();
    const node = jobs.queue.node;
    if (node.transport !== "custom") {
      throw new Error("expected the custom node transport");
    }
    const queue = node.producer({
      binding: null,
      ctx: async () => app.ctx,
      env: undefined,
      jobs,
    });
    expect(queue.delayPolicy).toEqual({ maxDelayMs: 2_147_483_647, rounding: "exact" });
    const result = await queue.enqueue("queueOverdueNotices", null, { delayMs: 0 });
    expect(result).toMatchObject({ effectiveDelayMs: 0, kind: "enqueued" });
    const runtime = queue as unknown as { drain(): Promise<void>; pendingCount(): number };
    await runtime.drain();
    await app.jobs.drain();
    expect(runtime.pendingCount()).toBe(0);
    expect(app.ctx.sentMessages).toHaveLength(1);
  });

  it("staggers notice sends one second apart with delayMs", async () => {
    const app = makeApp();
    (app.ctx.circulation.loans[1] as Loan).dueAt = "2026-12-01";
    const enqueued: { delayMs: number | undefined; idempotencyKey: string | undefined }[] = [];
    app.ctx.jobQueue = {
      delayPolicy: MEMORY_JOB_DELAY_POLICY,
      enqueue: async (_name, _payload, options) => {
        enqueued.push({
          delayMs: options?.delayMs,
          idempotencyKey: options?.idempotencyKey,
        });
        return { effectiveDelayMs: options?.delayMs ?? 0, id: "job-x", kind: "enqueued" };
      },
    };
    await jobs.run(app.ctx, "queueOverdueNotices", null);
    expect(enqueued).toEqual([
      { delayMs: 0, idempotencyKey: "overdue-loan-1-2026-12-07" },
      { delayMs: 1000, idempotencyKey: "overdue-loan-2-2026-12-01" },
    ]);
  });
});
