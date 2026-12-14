import { parentPort } from "node:worker_threads";
import type { WorkerTaskResult } from "./image-pool.ts";
import {
  runImageWorkerTask,
  type GeneratedVariants,
  type ImageWorkerTask,
} from "./image-variants.ts";

const port = parentPort as NonNullable<typeof parentPort>;

port.on("message", (task: ImageWorkerTask) => {
  runImageWorkerTask(task).then(
    (value) => {
      const result: WorkerTaskResult<GeneratedVariants> = { ok: true, value };
      port.postMessage(result);
    },
    (error: unknown) => {
      const result: WorkerTaskResult<GeneratedVariants> = {
        message: error instanceof Error ? error.message : String(error),
        ok: false,
      };
      port.postMessage(result);
    },
  );
});
