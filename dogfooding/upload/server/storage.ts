import { type ObjectStore } from "@kamski-js/backend";
import { createFileObjectStore } from "@kamski-js/stores/node";
import { join } from "node:path";

export function bindPhotoEnv(_env: unknown, _options?: { production?: boolean }): void {}

export function createPhotoStore(): ObjectStore {
  return createFileObjectStore({ directory: join(process.cwd(), ".data", "photos") });
}
