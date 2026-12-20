import { describe, expect, it } from "vite-plus/test";
import {
  cloudflareConfigSource,
  cloudflareWorkerDeclaration,
  wranglerJsoncSource,
} from "./build/entry-sources.ts";

describe("generated queue consumer config", () => {
  it("declares the jobs queue consumer and producer-only bindings in both config formats", () => {
    const declaration = cloudflareWorkerDeclaration({
      jobsQueue: {
        binding: "JOBS",
        consumer: {
          batchSize: 25,
          batchTimeoutMs: 5000,
          deadLetterQueue: null,
          maxConcurrency: 10,
        },
        maxAttempts: 5,
      },
      name: "app",
      queueBindings: ["OUTBOX"],
      schedules: ["0 9 * * 1"],
    });
    const source = cloudflareConfigSource(declaration);
    expect(source).toContain('import { bindings, defineConfig, triggers } from "cf/config";');
    expect(source).toContain('\t\t\tJOBS: bindings.queue({ name: "app-jobs" }),');
    expect(source).toContain('\t\t\tOUTBOX: bindings.queue({ name: "app-outbox" }),');
    expect(source).toContain('\t\t\ttriggers.scheduled({ schedule: "0 9 * * 2" }),');
    expect(source).toContain(
      '\t\t\ttriggers.queue({ name: "app-jobs", maxRetries: 4, deadLetterQueue: "app-jobs-dlq", maxBatchSize: 25, maxBatchTimeout: 5, maxConcurrency: 10 }),',
    );
    expect(source).not.toContain('triggers.queue({ name: "app-outbox"');
    const parsed: unknown = JSON.parse(
      wranglerJsoncSource(declaration).slice(wranglerJsoncSource(declaration).indexOf("{")),
    );
    expect(parsed).toMatchObject({
      queues: {
        consumers: [
          {
            dead_letter_queue: "app-jobs-dlq",
            max_batch_size: 25,
            max_batch_timeout: 5,
            max_concurrency: 10,
            max_retries: 4,
            queue: "app-jobs",
          },
        ],
        producers: [
          { binding: "OUTBOX", queue: "app-outbox" },
          { binding: "JOBS", queue: "app-jobs" },
        ],
      },
      triggers: { crons: ["0 9 * * 2"] },
    });
    expect(() =>
      cloudflareWorkerDeclaration({
        jobsQueue: declaration.jobsQueue,
        name: "app",
        queueBindings: ["JOBS"],
      }),
    ).toThrow("declared twice");
    const producerOnly = cloudflareWorkerDeclaration({ name: "app", queueBindings: ["OUTBOX"] }),
      producerParsed: unknown = JSON.parse(
        wranglerJsoncSource(producerOnly).slice(wranglerJsoncSource(producerOnly).indexOf("{")),
      );
    expect(producerParsed).toMatchObject({
      queues: { producers: [{ binding: "OUTBOX", queue: "app-outbox" }] },
    });
    expect(wranglerJsoncSource(producerOnly)).not.toContain("consumers");
  });

  it("omits the dead letter queue when the declaration disables it", () => {
    const declaration = cloudflareWorkerDeclaration({
      jobsQueue: {
        binding: "JOBS",
        consumer: {
          batchSize: null,
          batchTimeoutMs: null,
          deadLetterQueue: false,
          maxConcurrency: null,
        },
        maxAttempts: 1,
      },
      name: "app",
    });
    expect(cloudflareConfigSource(declaration)).toContain(
      '\t\t\ttriggers.queue({ name: "app-jobs", maxRetries: 0 }),',
    );
    expect(wranglerJsoncSource(declaration)).not.toContain("dead_letter_queue");
    const named = cloudflareWorkerDeclaration({
      jobsQueue: {
        binding: "JOBS",
        consumer: {
          batchSize: null,
          batchTimeoutMs: null,
          deadLetterQueue: "app-dead",
          maxConcurrency: null,
        },
        maxAttempts: 2,
      },
      name: "app",
    });
    expect(cloudflareConfigSource(named)).toContain('deadLetterQueue: "app-dead"');
    expect(wranglerJsoncSource(named)).toContain('"dead_letter_queue": "app-dead"');
  });
});
