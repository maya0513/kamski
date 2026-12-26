import { createR2ObjectStore } from "@kamski-js/stores/r2";
import { defineDeferredObjectStore, r2Binding, type ObjectStore } from "@kamski-js/backend";

const deferred = defineDeferredObjectStore((env) => createR2ObjectStore(r2Binding(env, "PHOTOS")), {
  scope: "shared",
});

export function bindPhotoEnv(env: unknown): void {
  deferred.bind(env);
}

export function createPhotoStore(): ObjectStore {
  return deferred.store;
}
