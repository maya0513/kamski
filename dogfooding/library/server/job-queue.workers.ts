import {
  createQueueProducer,
  queueBinding,
  type JobQueue,
  type QueueBindingLike,
} from "@kamski-js/backend";
import type { JobsCtx } from "./jobs.ts";

let binding: QueueBindingLike | null = null;

export function bindJobEnv(env: unknown): void {
  if (env !== undefined && binding === null) {
    binding = queueBinding(env, "JOBS");
  }
}

export function createJobQueue(_ctx: () => JobsCtx): JobQueue {
  return {
    enqueue: async (name, payload, options) => {
      if (binding === null) {
        throw new Error("the JOBS queue binding is not bound yet");
      }
      return createQueueProducer(binding).enqueue(name, payload, options);
    },
  };
}
