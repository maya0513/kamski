import { createMemoryObjectStore } from "@kamski-js/stores";
import { type ObjectStore } from "@kamski-js/backend";

export function bindPhotoEnv(_env: unknown): void {}

export function createPhotoStore(): ObjectStore {
  return createMemoryObjectStore();
}
