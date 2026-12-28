export function fireAndForget(promise: Promise<unknown>): void {
  promise.catch((): void => undefined);
}
