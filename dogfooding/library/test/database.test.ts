import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveDatabasePath } from "../server/database.ts";

describe("resolveDatabasePath", () => {
  it("prefers the declared path, then memory in tests, then the data directory", () => {
    expect(resolveDatabasePath({ LIBRARY_DATABASE_PATH: "/tmp/library.db", NODE_ENV: "test" })).toBe(
      "/tmp/library.db",
    );
    expect(resolveDatabasePath({ LIBRARY_DATABASE_PATH: "", NODE_ENV: "test" })).toBe(":memory:");
    expect(resolveDatabasePath({})).toBe(join(process.cwd(), ".data", "library.db"));
  });
});
