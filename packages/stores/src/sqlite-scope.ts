export function sqliteStoreScope(path: string): "host" | "process" {
  if (path === ":memory:") {
    return "process";
  }
  if (!path.startsWith("file:")) {
    return "host";
  }
  const rest = path.slice("file:".length),
    queryIndex = rest.indexOf("?"),
    name = queryIndex === -1 ? rest : rest.slice(0, queryIndex),
    query = queryIndex === -1 ? "" : rest.slice(queryIndex + 1);
  if (name === ":memory:") {
    return "process";
  }
  return new URLSearchParams(query).get("mode") === "memory" ? "process" : "host";
}
