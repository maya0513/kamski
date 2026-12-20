import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { defineJobs, defineLifecycle } from "@kamski-js/core";
import { v } from "@kamski-js/validation";
import { resolveConfig } from "./config.ts";
import { assertServerDeclaration } from "./server-declaration.ts";
import { writeBuildManifest } from "./server/build-manifest.ts";
import { createWorker } from "./server/cloudflare.ts";
import { startServer } from "./server/node.ts";
import { assertServerEntryModule } from "./server/server-entry-module.ts";
import { fakeEntry } from "./runtime.test-helpers.ts";
import { createJobsHarness } from "./testing.ts";

interface Ctx {
  done: string[];
}

function workerWithJobs(withCtx: boolean) {
  const jobs = defineJobs({
      jobs: {
        greet: {
          handler: (c: Ctx, payload) => {
            c.done.push(payload.name);
          },
          payload: v.object({ name: v.string() }),
        },
      },
      schedules: [
        { cron: "0 * * * *", job: "greet", payload: { name: "hourly" }, timeZone: "UTC" },
      ],
    }),
    harness = createJobsHarness({ createCtx: (): Ctx => ({ done: [] }), jobs }),
    { ctx } = harness,
    worker = createWorker({
      config: resolveConfig({ title: "jobs" }),
      entry: fakeEntry({
        ...(withCtx ? { getCtx: async () => ctx } : {}),
        jobs,
      }),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
  return { ctx, harness, worker };
}

describe("worker background handlers", () => {
  it("runs scheduled and queue jobs through the declared jobs", async () => {
    const { ctx, harness, worker } = workerWithJobs(true),
      waits: Promise<unknown>[] = [],
      execution = {
        waitUntil: (promise: Promise<unknown>): void => {
          waits.push(promise);
        },
      };
    await worker.scheduled({ cron: "0 * * * *", scheduledTime: 0 }, {}, execution);
    await harness.drain();
    const events: string[] = [];
    await worker.queue(
      {
        messages: [
          {
            ack: () => events.push("ack"),
            attempts: 1,
            body: { id: "1", name: "greet", payload: { name: "queued" } },
            retry: () => events.push("retry"),
          },
        ],
        queue: "jobs",
      },
      {},
      execution,
    );
    expect(ctx.done).toEqual(["hourly", "queued"]);
    expect(events).toEqual(["ack"]);
    expect(waits).toHaveLength(2);
  });

  it("logs final queue failures and poison messages instead of dropping them silently", async () => {
    const jobs = defineJobs({
        jobs: {
          hopeless: {
            handler: () => {
              throw new Error("always");
            },
            maxAttempts: 2,
            payload: v.null(),
          },
        },
      }),
      worker = createWorker({
        config: resolveConfig({ title: "jobs" }),
        entry: fakeEntry({ getCtx: async () => ({ done: [] }), jobs }),
        hasError: false,
        hasNotfound: false,
        pages: [],
      }),
      events: string[] = [],
      message = (body: unknown, attempts: number) => ({
        ack: () => events.push(`ack:${attempts}`),
        attempts,
        body,
        retry: () => events.push(`retry:${attempts}`),
      }),
      spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await worker.queue(
        {
          messages: [
            message({ name: "hopeless", payload: null }, 1),
            message({ name: "hopeless", payload: null }, 2),
            message("garbage", 1),
          ],
          queue: "jobs",
        },
        {},
        { waitUntil: (): void => {} },
      );
      expect(events.toSorted()).toEqual(["ack:1", "ack:2", "retry:1"]);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenCalledWith('queue job "hopeless" failed', expect.any(Error));
      expect(spy).toHaveBeenCalledWith("queue message failed", expect.any(TypeError));
    } finally {
      spy.mockRestore();
    }
  });

  it("rejects a hand-built config that still declares cloudflare.crons", () => {
    const jobs = defineJobs({
      jobs: { greet: { handler: () => {}, payload: v.null() } },
      schedules: [{ cron: "0 * * * *", job: "greet", payload: null, timeZone: "UTC" }],
    });
    expect(
      createWorker({
        config: resolveConfig({ cloudflare: { queueBindings: ["JOBS"] }, title: "jobs" }),
        entry: fakeEntry({ jobs }),
        hasError: false,
        hasNotfound: false,
        pages: [],
      }),
    ).toBeDefined();
    expect(() =>
      createWorker({
        config: {
          ...resolveConfig({ title: "jobs" }),
          cloudflare: { crons: ["0 * * * *"] },
        } as never,
        entry: fakeEntry({ jobs }),
        hasError: false,
        hasNotfound: false,
        pages: [],
      }),
    ).toThrow("cloudflare.crons is no longer declared");
  });

  it("fails loudly without declared jobs or ctx", async () => {
    const execution = { waitUntil: (): void => {} },
      bare = createWorker({
        config: resolveConfig({ title: "bare" }),
        entry: fakeEntry(),
        hasError: false,
        hasNotfound: false,
        pages: [],
      });
    await expect(
      bare.scheduled({ cron: "0 * * * *", scheduledTime: 0 }, {}, execution),
    ).rejects.toThrow("no jobs");
    await expect(bare.queue({ messages: [], queue: "jobs" }, {}, execution)).rejects.toThrow(
      "no jobs",
    );
    const { worker } = workerWithJobs(false);
    await expect(
      worker.scheduled({ cron: "0 * * * *", scheduledTime: 0 }, {}, execution),
    ).rejects.toThrow("cannot provide the app ctx");
  });
});

describe("jobs declarations", () => {
  it("validates server declaration and entry module jobs", () => {
    const jobs = defineJobs({ jobs: { greet: { handler: (_c: Ctx) => {}, payload: v.null() } } });
    expect(assertServerDeclaration({ createCtx: () => ({}), jobs }).jobs).toBe(jobs);
    expect(() => assertServerDeclaration({ createCtx: () => ({}), jobs: {} })).toThrow(
      "defineJobs",
    );
    const entry = {
      endpointList: [],
      enumerateStaticPaths: async () => ({}),
      executeBackend: async () => null,
      features: { endpointCount: 0, hasLoad: false },
      hooks: null,
      islandTriggers: {},
      jobs,
      layoutDeclarations: {},
      middleware: null,
      openApiDocument: null,
      pageDeclarations: {},
      renderAll: async () => [],
      renderFeeds: async () => [],
      renderRoute: async () => ({ skipped: true }),
      renderRuntimeRoute: async () => ({ skipped: true }),
    };
    expect(assertServerEntryModule(entry).jobs).toBe(jobs);
    expect(assertServerEntryModule({ ...entry, health: {}, lifecycle: {} }).health).toEqual({});
    expect(
      assertServerEntryModule({ ...entry, health: null, lifecycle: null }).lifecycle,
    ).toBeNull();
    expect(() => assertServerEntryModule({ ...entry, health: "nope" })).toThrow(
      "health must be an object or null",
    );
    expect(() => assertServerEntryModule({ ...entry, lifecycle: "nope" })).toThrow(
      "lifecycle must be an object or null",
    );
    expect(assertServerEntryModule({ ...entry, jobs: null }).jobs).toBeNull();
    expect(() => assertServerEntryModule({ ...entry, jobs: "nope" })).toThrow(
      "jobs must be an object or null",
    );
  });
});

async function builtRoot(entryLines: string[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-jobs-"));
  await writeBuildManifest(root, {
    config: resolveConfig({ title: "jobs" }),
    feedPaths: [],
    hasError: false,
    hasNotfound: false,
    pages: [],
    staticHeaderRules: [],
    stylesheets: [],
  });
  const serverDir = join(root, ".kamski", "internal", "server");
  await mkdir(serverDir, { recursive: true });
  await mkdir(join(root, "dist"), { recursive: true });
  await writeFile(join(serverDir, "entry-server.js"), entryLines.join("\n"));
  return root;
}

const entryBase = [
  "export const pageDeclarations = {};",
  "export const layoutDeclarations = {};",
  "export const endpointList = [];",
  "export const features = { endpointCount: 0, hasLoad: false };",
  "export const middleware = null;",
  "export const hooks = null;",
  "export const openApiDocument = null;",
  "export const islandTriggers = {};",
  "export async function renderAll() { return []; }",
  "export async function renderRoute() { return { skipped: true }; }",
  "export async function renderRuntimeRoute() { return { skipped: true }; }",
  "export async function executeBackend() { return null; }",
  "export async function renderFeeds() { return []; }",
  "export async function enumerateStaticPaths() { return {}; }",
];

describe("node schedule runner wiring", () => {
  it("starts declared schedules and stops them on shutdown", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export const jobs = { names: ['tick'], schedules: [{ catchUp: 'skip', cron: '* * * * *', delivery: 'enqueue', id: 'tick:* * * * *', job: 'tick', overlap: 'allow', payload: null, timeZone: 'UTC' }], dedupeStore: null, has: () => true, idempotency: () => null, preparePayload: (name, payload) => ({ canonical: 'null', payload }), run: async () => {} };",
      "export async function getCtx() { return { jobQueue: { delayPolicy: { maxDelayMs: 0, rounding: 'exact' }, enqueue: async () => { globalThis.kamskiTicks = (globalThis.kamskiTicks ?? 0) + 1; return { effectiveDelayMs: 0, id: 'x', kind: 'enqueued' }; } } }; }",
      "export async function drainJobs() { globalThis.kamskiDrained = true; }",
    ]);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-15T10:59:30Z"));
      const server = await startServer(root, { port: 0 });
      expect(server.port).toBeGreaterThan(0);
      expect(server.shuttingDown).toBe(false);
      await vi.advanceTimersByTimeAsync(31_000);
      expect((globalThis as { kamskiTicks?: number }).kamskiTicks).toBeGreaterThanOrEqual(1);
      const closing = server.close();
      await vi.advanceTimersByTimeAsync(1000);
      await closing;
      expect(server.shuttingDown).toBe(true);
      expect((globalThis as { kamskiDrained?: boolean }).kamskiDrained).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects schedules without a ctx provider", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export const jobs = { names: ['tick'], schedules: [{ cron: '0 * * * *', job: 'tick', payload: null, timeZone: 'UTC' }], has: () => true, preparePayload: (name, payload) => ({ canonical: 'null', payload }), run: async () => {} };",
    ]);
    await expect(startServer(root, { port: 0 })).rejects.toThrow("cannot provide the app ctx");
  });
});

describe("node shutdown job drain", () => {
  it("drains jobs on shutdown even without schedules", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export const jobs = { names: ['tick'], schedules: [] };",
      "export async function getCtx() { return {}; }",
      "export async function drainJobs() { globalThis.kamskiDrainedOnly = true; }",
    ]);
    const server = await startServer(root, { port: 0 });
    await server.shutdown();
    expect((globalThis as { kamskiDrainedOnly?: boolean }).kamskiDrainedOnly).toBe(true);
  });

  it("bounds the drain by the lifecycle drain timeout", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export const jobs = { names: ['tick'], schedules: [] };",
      "export async function getCtx() { return {}; }",
      "export async function drainJobs() { await new Promise(() => {}); }",
    ]);
    const server = await startServer(root, {
      lifecycle: defineLifecycle({ drainTimeoutMs: 20 }),
      port: 0,
    });
    await server.shutdown();
    expect(server.shuttingDown).toBe(true);
  });
});

describe("node shutdown without a drain hook", () => {
  it("shuts down when the entry declares jobs but no drainJobs", async () => {
    const root = await builtRoot([
      ...entryBase,
      "export const jobs = { names: ['tick'], schedules: [] };",
      "export async function getCtx() { return {}; }",
    ]);
    const server = await startServer(root, { port: 0 });
    await server.shutdown();
    expect(server.shuttingDown).toBe(true);
  });
});
