export function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | null = null;
  return (): Promise<T> => {
    cached ??= load();
    return cached;
  };
}
