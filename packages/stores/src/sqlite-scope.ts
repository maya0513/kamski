export function sqliteStoreScope(path: string): "host" | "process" {
  return path === ":memory:" || path.startsWith("file::memory:") || path.includes("mode=memory")
    ? "process"
    : "host";
}
