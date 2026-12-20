import { describe, it } from "vite-plus/test";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";
import { defineHealth, defineJobs, defineSecret, safeReturnPath, withReturnPath } from "./index.ts";
import { v } from "@kamski-js/validation";
import { createMemoryJobQueue } from "./jobs.ts";

describe("declaration error kinds", () => {
  it("raises TypeError for wrong types and Error for wrong values", () => {
    expectTypeError(() => defineSecret({ name: 42 as never, developmentDefault: "x".repeat(32) }));
    expectPlainError(() => defineSecret({ name: "", developmentDefault: "x".repeat(32) }));
    expectTypeError(() => defineSecret({ name: "APP_SECRET", developmentDefault: 42 as never }));
    expectPlainError(() => defineSecret({ name: "APP_SECRET", developmentDefault: "short" }));
    expectTypeError(() =>
      defineSecret({
        name: "APP_SECRET",
        developmentDefault: "x".repeat(32),
        previousName: 42 as never,
      }),
    );
    expectTypeError(() => defineJobs({ jobs: [] as never }));
    expectPlainError(() => defineJobs({ jobs: {} }));
    expectTypeError(() =>
      defineJobs({
        jobs: { greet: { handler: () => {}, payload: v.null() } },
        schedules: [{ cron: "0 * * * *", job: 42 as never, payload: null, timeZone: "UTC" }],
      }),
    );
    expectTypeError(() => defineHealth({ livenessPath: 42 as never }));
    expectTypeError(() => safeReturnPath("/x", 42 as never));
    expectPlainError(() => safeReturnPath("/x", "https://example.com"));
    expectTypeError(() => withReturnPath(42 as never, "/x"));
    expectPlainError(() => withReturnPath("https://example.com", "/x"));
  });

  it("raises TypeError for a non-string enqueue id", async () => {
    const jobs = defineJobs({ jobs: { greet: { handler: () => {}, payload: v.null() } } });
    const queue = createMemoryJobQueue({ ctx: () => null, jobs });
    await queue.enqueue("greet", null, { id: 42 as never }).then(
      () => {
        throw new Error("expected enqueue to reject");
      },
      (error: unknown) => {
        if (!(error instanceof TypeError)) {
          throw new TypeError("expected a TypeError");
        }
      },
    );
  });
});
