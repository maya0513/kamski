import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { isRecord } from "./shared.ts";

export function imageWorkerCount(taskCount: number): number {
  return Math.max(1, Math.min(8, taskCount, availableParallelism()));
}

export function imageWorkerUrl(from: URL = new URL(import.meta.url)): URL | null {
  const dir = dirname(fileURLToPath(from));
  const candidates = [
    join(dir, "image-worker.ts"),
    join(dir, "image-worker.js"),
    join(dir, "build", "image-worker.js"),
    join(dir, "..", "build", "image-worker.js"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return new URL(`file://${candidate}`);
    }
  }
  return null;
}

export async function runWorkerPool<T>(args: {
  tasks: readonly unknown[];
  workerCount: number;
  workerUrl: URL;
}): Promise<T[]> {
  const results: T[] = Array.from<T>({ length: args.tasks.length });
  let next = 0;
  const runWorker = async (): Promise<void> => {
    const worker = new Worker(args.workerUrl);
    try {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= args.tasks.length) {
          return;
        }
        const value = await new Promise<T>((resolvePromise, rejectPromise) => {
          const cleanup = (): void => {
            worker.off("message", onMessage);
            worker.off("error", onError);
            worker.off("exit", onExit);
          };
          const onMessage = (message: unknown): void => {
            cleanup();
            if (isRecord(message) && message.ok === true) {
              resolvePromise(message.value as T);
            } else if (isRecord(message) && typeof message.message === "string") {
              rejectPromise(new Error(message.message));
            } else {
              rejectPromise(new Error("image worker answered with a malformed result"));
            }
          };
          const onError = (error: Error): void => {
            cleanup();
            rejectPromise(error);
          };
          const onExit = (code: number): void => {
            cleanup();
            rejectPromise(new Error(`image worker exited with code ${code}`));
          };
          worker.on("message", onMessage);
          worker.on("error", onError);
          worker.on("exit", onExit);
          worker.postMessage(args.tasks[index]);
        });
        results[index] = value;
      }
    } finally {
      await worker.terminate();
    }
  };
  const count = Math.max(1, Math.min(args.workerCount, args.tasks.length));
  await Promise.all(Array.from({ length: count }, async () => runWorker()));
  return results;
}
