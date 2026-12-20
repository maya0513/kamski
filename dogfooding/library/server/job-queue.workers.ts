import {
  CLOUDFLARE_JOB_DELAY_POLICY,
  createQueueProducer,
  queueBinding,
  type JobQueue,
  type QueueBindingLike,
} from "@kamski-js/backend";
import { bindDedupeEnv } from "./job-dedupe.ts";
import { jobs, type LibraryJobPayloads, type JobsCtx } from "./jobs.ts";

let binding: QueueBindingLike | null = null;

export function bindJobEnv(env: unknown): void {
  bindDedupeEnv(env);
  if (env !== undefined && binding === null) {
    binding = queueBinding(env, "JOBS");
  }
}

export function createJobQueue(_ctx: () => JobsCtx): JobQueue<LibraryJobPayloads> {
  return {
    delayPolicy: CLOUDFLARE_JOB_DELAY_POLICY,
    enqueue: async (name, payload, options) => {
      if (binding === null) {
        throw new Error("the JOBS queue binding is not bound yet");
      }
      return createQueueProducer(binding, jobs).enqueue(name, payload, options);
    },
  };
}
