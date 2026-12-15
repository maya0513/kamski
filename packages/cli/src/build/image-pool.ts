import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

export type WorkerTaskResult<R> = { ok: true; value: R } | { message: string; ok: false };

export function imageWorkerUrl(baseUrl: string | URL = import.meta.url): URL | null {
  const candidates = [
    "./image-worker.js",
    "./image-worker.ts",
    "./build/image-worker.js",
    "./build/image-worker.ts",
  ];
  for (const candidate of candidates) {
    const url = new URL(candidate, baseUrl);
    if (existsSync(fileURLToPath(url))) {
      return url;
    }
  }
  return null;
}

export function imageWorkerCount(taskCount: number): number {
  return Math.min(taskCount, availableParallelism(), 8);
}

async function runWorkerTask<R>(worker: Worker, task: unknown): Promise<R> {
  const result = await new Promise<WorkerTaskResult<R>>((resolvePromise, rejectPromise) => {
    const onMessage = (message: WorkerTaskResult<R>): void => {
      cleanup();
      resolvePromise(message);
    };
    const onError = (error: Error): void => {
      cleanup();
      rejectPromise(error);
    };
    const onExit = (code: number): void => {
      cleanup();
      rejectPromise(
        new Error(
          `image worker exited with code ${code} before answering: the image transformation did not complete, so run the build again`,
        ),
      );
    };
    const cleanup = (): void => {
      worker.off("message", onMessage);
      worker.off("error", onError);
      worker.off("exit", onExit);
    };
    worker.on("message", onMessage);
    worker.on("error", onError);
    worker.on("exit", onExit);
    worker.postMessage(task);
  });
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.value;
}

export async function runWorkerPool<R>(args: {
  tasks: readonly unknown[];
  workerCount: number;
  workerUrl: URL;
}): Promise<R[]> {
  const results: R[] = Array.from({ length: args.tasks.length });
  const workers = Array.from(
    { length: Math.min(args.workerCount, args.tasks.length) },
    () => new Worker(args.workerUrl),
  );
  let next = 0;
  try {
    await Promise.all(
      workers.map(async (worker) => {
        for (;;) {
          const index = next;
          next += 1;
          if (index >= args.tasks.length) {
            return;
          }
          results[index] = await runWorkerTask<R>(worker, args.tasks[index]);
        }
      }),
    );
  } finally {
    await Promise.all(
      workers.map(async (worker) => {
        await worker.terminate();
      }),
    );
  }
  return results;
}
