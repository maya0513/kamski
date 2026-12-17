import { v } from "@kamski-js/validation";
import { describe, it } from "vite-plus/test";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";
import { assertCollectionDefinition, reference } from "./declare.ts";

describe("declaration error kinds", () => {
  it("raises TypeError for wrong types and Error for wrong values", () => {
    const schema = v.object({ title: v.string() });
    expectTypeError(() => reference(42 as never));
    expectPlainError(() => reference("1bad"));
    expectTypeError(() =>
      assertCollectionDefinition("collection", {
        type: "content",
        trust: "author",
        dir: "x",
        schema,
        search: "title",
      }),
    );
    expectPlainError(() =>
      assertCollectionDefinition("collection", {
        type: "content",
        trust: "author",
        dir: "x",
        schema,
        search: [],
      }),
    );
    expectTypeError(() => assertCollectionDefinition("collection", { type: 42, dir: "x", schema }));
    expectPlainError(() =>
      assertCollectionDefinition("collection", { type: "page", dir: "x", schema }),
    );
    expectTypeError(() =>
      assertCollectionDefinition("collection", {
        type: "content",
        trust: "author",
        dir: "x",
        schema,
        draft: 42,
      }),
    );
    expectPlainError(() =>
      assertCollectionDefinition("collection", {
        type: "content",
        trust: "author",
        dir: "x",
        schema,
        draft: "",
      }),
    );
  });
});
