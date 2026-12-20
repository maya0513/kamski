import { createMemoryJobDedupeStore, type JobDedupeStore } from "@kamski-js/backend";

export const dedupeStore: JobDedupeStore = createMemoryJobDedupeStore();

export function bindDedupeEnv(_env: unknown): void {}
