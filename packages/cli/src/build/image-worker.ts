import { parentPort } from "node:worker_threads";
import { runImageWorkerTask, type ImageWorkerTask } from "./image-variants.ts";
import { errorMessage } from "./shared.ts";

parentPort?.on("message", (task: ImageWorkerTask) => {
  runImageWorkerTask(task).then(
    (value) => {
      parentPort?.postMessage({ ok: true, value });
    },
    (error: unknown) => {
      parentPort?.postMessage({ message: errorMessage(error), ok: false });
    },
  );
});
