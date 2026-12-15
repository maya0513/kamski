export function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | null = null;
  return async (): Promise<T> => {
    cached ??= load();
    const value = await cached;
    return value;
  };
}
