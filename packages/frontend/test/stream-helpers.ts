import type { ComponentChildren } from "preact";
import type { AsyncBoundaryTask } from "../src/render/stream.ts";

/** Await を含むタスク（lint の require-await 対策を兼ねる）。 */
export function taskOf(content: ComponentChildren): AsyncBoundaryTask {
  return async () => {
    await Promise.resolve();
    return content;
  };
}

/** 非同期に失敗するタスク。 */
export function failingTask(error: unknown): AsyncBoundaryTask {
  return async () => {
    await Promise.resolve();
    throw error;
  };
}

async function drainChunks(
  gen: AsyncGenerator<string, unknown, undefined>,
  chunks: string[],
): Promise<unknown> {
  const step = await gen.next();
  if (step.done === true) {
    return step.value;
  }
  chunks.push(step.value);
  return drainChunks(gen, chunks);
}

export async function collectChunks(
  gen: AsyncGenerator<string, unknown, undefined>,
): Promise<{ chunks: string[]; islands: unknown }> {
  const chunks: string[] = [];
  const islands = await drainChunks(gen, chunks);
  return { chunks, islands };
}
