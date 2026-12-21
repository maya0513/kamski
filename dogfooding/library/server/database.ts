import { join } from "node:path";

export function resolveDatabasePath(env: Record<string, string | undefined>): string {
  if (env.LIBRARY_DATABASE_PATH !== undefined && env.LIBRARY_DATABASE_PATH !== "") {
    return env.LIBRARY_DATABASE_PATH;
  }
  if (env.NODE_ENV === "test") {
    return ":memory:";
  }
  return join(process.cwd(), ".data", "library.db");
}
