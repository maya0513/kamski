import { describe, expect, it, vi } from "vitest";
import { MEMORY_JOB_DELAY_POLICY } from "@kamski-js/backend";
import config from "../kamski.config.ts";
import { returnLoan, type Loan } from "../server/circulation.ts";
import { jobs } from "../server/jobs.ts";
import {
  createNotificationOutbox,
  deliverOverdueNotice,
  noticeCounts,
  overdueNoticeMessage,
  planOverdueNotices,
  type NoticeMessage,
  type OverdueNotice,
} from "../server/notifications.ts";
import { call, FIXED_TODAY, logIn, makeApp, type TestApp } from "./test-helpers.ts";

function plan(app: TestApp, today: string = FIXED_TODAY): OverdueNotice[] {
  return planOverdueNotices(
    app.ctx.outbox,
    app.ctx.circulation,
    app.ctx.books,
    app.ctx.users,
    today,
  );
}

function onlyNotice(app: TestApp): OverdueNotice {
  const notice = app.ctx.outbox.entries[0];
  if (notice === undefined || app.ctx.outbox.entries.length !== 1) {
    throw new Error("expected exactly one outbox entry");
  }
  return notice;
}

async function waitForStatus(app: TestApp, status: string): Promise<void> {
  await app.jobs.drain();
  expect(onlyNotice(app).status).toBe(status);
}

describe("overdue notice planning", () => {
  it("records one pending notice for the seeded overdue loan, once per due date", () => {
    const app = makeApp();
    const queued = plan(app);
    expect(queued).toHaveLength(1);
    expect(onlyNotice(app)).toEqual({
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
    expect(plan(app)).toEqual(queued);
    expect(plan(app, "2026-12-14")).toEqual(queued);
    expect(app.ctx.outbox.entries).toHaveLength(1);
  });

  it("skips current, returned, and unknown-member loans and falls back to the slug", () => {
    const app = makeApp();
    const loans = app.ctx.circulation.loans;
    (loans[0] as Loan).bookSlug = "gone";
    (loans[1] as Loan).dueAt = "2026-12-01";
    (loans[1] as Loan).userId = "u-ghost";
    const queued = plan(app);
    expect(queued).toHaveLength(1);
    expect(onlyNotice(app).bookTitle).toBe("gone");
  });

  it("cancels an unsent notice when the loan is returned before delivery", () => {
    const app = makeApp();
    plan(app);
    const returned = returnLoan(
      app.ctx.circulation,
      { role: "member", userId: "u-mina" },
      "loan-1",
      FIXED_TODAY,
    );
    expect(returned.ok).toBe(true);
    expect(plan(app)).toEqual([]);
    expect(onlyNotice(app).status).toBe("cancelled");
    expect(plan(app)).toEqual([]);
  });

  it("cancels the old notice and records a new one when the due date moves", () => {
    const app = makeApp();
    plan(app);
    (app.ctx.circulation.loans[0] as Loan).dueAt = "2026-12-01";
    const queued = plan(app);
    expect(app.ctx.outbox.entries.map((entry) => entry.status)).toEqual(["cancelled", "pending"]);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.id).toBe("overdue-loan-1-2026-12-01");
    expect(queued[0]?.daysOverdue).toBe(12);
    expect(queued[0]?.fineYen).toBe(240);
  });

  it("counts notices by status", () => {
    const app = makeApp();
    plan(app);
    const outbox = createNotificationOutbox();
    const base = onlyNotice(app);
    outbox.entries.push(
      { ...base, id: "a", status: "pending" },
      { ...base, id: "b", status: "failed" },
      { ...base, id: "c", status: "sent" },
      { ...base, id: "d", status: "cancelled" },
      { ...base, id: "e", status: "sent" },
    );
    expect(noticeCounts(outbox)).toEqual({ cancelled: 1, failed: 1, pending: 1, sent: 2 });
    expect(noticeCounts(createNotificationOutbox())).toEqual({
      cancelled: 0,
      failed: 0,
      pending: 0,
      sent: 0,
    });
  });
});

describe("overdue notice delivery", () => {
  it("sends the composed message once and marks the notice sent", async () => {
    const app = makeApp();
    plan(app);
    const sent: NoticeMessage[] = [];
    const send = vi.fn(async (message: NoticeMessage) => {
      sent.push(message);
    });
    const notice = onlyNotice(app);
    await deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, notice.id, send, FIXED_TODAY);
    await deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, notice.id, send, FIXED_TODAY);
    expect(send).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      {
        body:
          "Hello,\n\n" +
          '"The Last Ferry" was due on 2026-12-07 and is now 6 days overdue.\n' +
          "The fine so far is ¥120. Please return it to Maple Street Library.\n",
        subject: "Overdue: The Last Ferry",
        to: "mina@library.example",
      },
    ]);
    expect(notice.status).toBe("sent");
    expect(notice.attempts).toBe(1);
    expect(notice.sentOn).toBe(FIXED_TODAY);
    expect(notice.lastError).toBeNull();
    expect(plan(app)).toEqual([]);
  });

  it("uses the singular for a loan one day overdue", () => {
    const app = makeApp();
    (app.ctx.circulation.loans[0] as Loan).dueAt = "2026-12-12";
    plan(app);
    expect(overdueNoticeMessage(onlyNotice(app)).body).toContain("is now 1 day overdue");
  });

  it("records a failed attempt, rethrows, and succeeds on the next attempt", async () => {
    const app = makeApp();
    plan(app);
    const notice = onlyNotice(app);
    let calls = 0;
    const send = async (): Promise<void> => {
      calls += 1;
      if (calls === 1) {
        throw new Error("mailbox unavailable");
      }
    };
    await expect(
      deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, notice.id, send, FIXED_TODAY),
    ).rejects.toThrow("mailbox unavailable");
    expect(notice.status).toBe("failed");
    expect(notice.attempts).toBe(1);
    expect(notice.lastError).toBe("mailbox unavailable");
    expect(plan(app)).toEqual([notice]);
    await deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, notice.id, send, FIXED_TODAY);
    expect(notice.status).toBe("sent");
    expect(notice.attempts).toBe(2);
    expect(notice.lastError).toBeNull();
  });

  it("records non-Error failures as text", async () => {
    const app = makeApp();
    plan(app);
    const notice = onlyNotice(app);
    const send = async (): Promise<void> => {
      throw "smtp down";
    };
    await expect(
      deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, notice.id, send, FIXED_TODAY),
    ).rejects.toBe("smtp down");
    expect(notice.lastError).toBe("smtp down");
  });

  it("rejects an unknown notice and never sends for a returned loan", async () => {
    const app = makeApp();
    plan(app);
    const notice = onlyNotice(app);
    const send = vi.fn(async () => {});
    await expect(
      deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, "overdue-nope", send, FIXED_TODAY),
    ).rejects.toThrow("overdue notice overdue-nope is not in the outbox");
    returnLoan(app.ctx.circulation, { role: "member", userId: "u-mina" }, "loan-1", FIXED_TODAY);
    await deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, notice.id, send, FIXED_TODAY);
    await deliverOverdueNotice(app.ctx.outbox, app.ctx.circulation, notice.id, send, FIXED_TODAY);
    expect(send).not.toHaveBeenCalled();
    expect(notice.status).toBe("cancelled");
    expect(notice.attempts).toBe(0);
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
    expect(app.ctx.outbox.entries).toHaveLength(1);
    expect(app.ctx.sentMessages).toHaveLength(1);
    expect(onlyNotice(app).attempts).toBe(1);
  });

  it("retries delivery through the queue after a transient failure", async () => {
    const app = makeApp();
    let calls = 0;
    app.ctx.sendNotice = async (message) => {
      calls += 1;
      if (calls === 1) {
        throw new Error("mailbox unavailable");
      }
      app.ctx.sentMessages.push(message);
    };
    await app.ctx.jobQueue.enqueue("queueOverdueNotices", null);
    await waitForStatus(app, "sent");
    expect(calls).toBe(2);
    expect(onlyNotice(app).attempts).toBe(2);
    expect(app.ctx.sentMessages).toHaveLength(1);
  });

  it("dead-letters after three attempts and retries the failed notice on the next run", async () => {
    const app = makeApp();
    app.ctx.sendNotice = async () => {
      throw new Error("mailbox unavailable");
    };
    await jobs.run(app.ctx, "queueOverdueNotices", null);
    await app.jobs.drain();
    const notice = onlyNotice(app);
    expect(notice.status).toBe("failed");
    expect(notice.attempts).toBe(3);
    expect(app.jobs.deadLetters()).toEqual([
      {
        attempts: 3,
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
      app.ctx.sentMessages.push(message);
    };
    await jobs.run(app.ctx, "queueOverdueNotices", null);
    await app.jobs.drain();
    expect(notice.status).toBe("sent");
    expect(notice.attempts).toBe(4);
    expect(app.ctx.outbox.entries).toHaveLength(1);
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
    expect(onlyNotice(app).status).toBe("pending");
    expect(onlyNotice(app).attempts).toBe(0);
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
    expect(app.ctx.outbox.entries).toHaveLength(1);
    expect(app.ctx.sentMessages).toHaveLength(1);
  });
});
