import { describe, it } from "vite-plus/test";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";
import {
  createMemoryObjectStore,
  createMemoryPageCacheStore,
  createMemoryRateLimitStore,
} from "./index.ts";
import { createFileObjectStore } from "./node.ts";

describe("declaration error kinds", () => {
  it("raises TypeError for wrong types and Error for wrong values", async () => {
    expectTypeError(() => createFileObjectStore({ directory: 42 as never }));
    expectPlainError(() => createFileObjectStore({ directory: "" }));
    const objects = createMemoryObjectStore();
    await objects.put(42 as never, "x").then(
      () => {
        throw new Error("expected put to reject");
      },
      (error: unknown) => {
        if (!(error instanceof TypeError)) {
          throw new TypeError("expected a TypeError");
        }
      },
    );
    await objects.list({ limit: "10" as never }).then(
      () => {
        throw new Error("expected list to reject");
      },
      (error: unknown) => {
        if (!(error instanceof TypeError)) {
          throw new TypeError("expected a TypeError");
        }
      },
    );
    await objects.put("a.txt", "x", { contentType: 42 as never }).then(
      () => {
        throw new Error("expected put to reject");
      },
      (error: unknown) => {
        if (!(error instanceof TypeError)) {
          throw new TypeError("expected a TypeError");
        }
      },
    );
    const cache = createMemoryPageCacheStore();
    await cache
      .set(
        "/",
        { meta: undefined, page: { bodyHtml: "", islands: [] }, title: "t" },
        { tagGenerations: ["1" as never], tags: ["a"], ttlMs: 1000 },
      )
      .then(
        () => {
          throw new Error("expected set to reject");
        },
        (error: unknown) => {
          if (!(error instanceof TypeError)) {
            throw new TypeError("expected a TypeError");
          }
        },
      );
    const limiter = createMemoryRateLimitStore();
    await limiter.consume(42 as never, { limit: 1, now: 0, windowMs: 1000 }).then(
      () => {
        throw new Error("expected consume to reject");
      },
      (error: unknown) => {
        if (!(error instanceof TypeError)) {
          throw new TypeError("expected a TypeError");
        }
      },
    );
    await limiter.consume("k", { limit: 1, now: "0" as never, windowMs: 1000 }).then(
      () => {
        throw new Error("expected consume to reject");
      },
      (error: unknown) => {
        if (!(error instanceof TypeError)) {
          throw new TypeError("expected a TypeError");
        }
      },
    );
  });
});
