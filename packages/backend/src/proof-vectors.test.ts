import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineEndpoint, defineRequirement } from "./index.ts";
import { v, type Schema } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

type SchemaVector =
  | { kind: "null" | "bool" | "str" }
  | { kind: "int"; lo: number | null; hi: number | null }
  | { kind: "lit"; value: string }
  | { kind: "arr"; item: SchemaVector }
  | { kind: "obj"; fields: { name: string; schema: SchemaVector; optional: boolean }[] }
  | { kind: "union"; options: SchemaVector[] };

type Expected = { ok: true; value: unknown } | { ok: false };

interface ValidateCase {
  schema: SchemaVector;
  value: unknown;
  fuel: number;
  expected: Expected;
}

interface DispatchCase extends ValidateCase {
  access: "public" | "required";
  granted: boolean;
}

const vectors = JSON.parse(
  readFileSync(new URL("../proofs/vectors.json", import.meta.url), "utf8"),
) as { validate: ValidateCase[]; dispatch: DispatchCase[] };

function schemaOf(vector: SchemaVector): Schema<unknown> {
  switch (vector.kind) {
    case "null": {
      return v.null();
    }
    case "bool": {
      return v.boolean();
    }
    case "int": {
      return v.number({
        int: true,
        ...(vector.lo === null ? {} : { min: vector.lo }),
        ...(vector.hi === null ? {} : { max: vector.hi }),
      });
    }
    case "str": {
      return v.string();
    }
    case "lit": {
      return v.literal(vector.value) as Schema<unknown>;
    }
    case "arr": {
      return v.array(schemaOf(vector.item)) as Schema<unknown>;
    }
    case "obj": {
      const shape: Record<string, Schema<unknown>> = {};
      for (const field of vector.fields) {
        shape[field.name] = field.optional
          ? (v.optional(schemaOf(field.schema)) as Schema<unknown>)
          : schemaOf(field.schema);
      }
      return v.object(shape) as Schema<unknown>;
    }
    case "union": {
      return v.union(vector.options.map((option) => schemaOf(option))) as Schema<unknown>;
    }
    default: {
      throw new Error("unknown schema vector");
    }
  }
}

describe("backend proof vectors", () => {
  it("carries the declared cases from the Lean model", () => {
    expect(vectors.validate.length).toBeGreaterThan(0);
    expect(vectors.dispatch.length).toBeGreaterThan(0);
  });

  it("validates each value as the model validates it", () => {
    for (const entry of vectors.validate) {
      const result = schemaOf(entry.schema).run(entry.value);
      if (entry.expected.ok) {
        expect(result).toEqual({ ok: true, value: entry.expected.value });
      } else {
        expect(result.ok).toBe(false);
      }
    }
  });

  it("dispatches each case through the gate the model describes", async () => {
    await Promise.all(
      vectors.dispatch.map(async (entry) => {
        const schema = schemaOf(entry.schema),
          requirement = defineRequirement("proof-vector-access", async () =>
            entry.granted
              ? { ok: true as const, value: true }
              : {
                  ok: false as const,
                  response: Response.json({ error: "unauthorized" }, { status: 401 }),
                },
          ),
          endpoint = defineEndpoint(
            {
              auth: entry.access === "public" ? "public" : { requires: [requirement] },
              input: { body: schema },
              invalidates: [],
              method: "POST",
              output: schema,
              path: "/vector",
            },
            async (input) => input.body,
          ),
          handler = createDispatcher([entryOf(endpoint)], {}),
          response = await handler(
            new Request("http://localhost/vector", {
              body: JSON.stringify(entry.value),
              headers: { "content-type": "application/json" },
              method: "POST",
            }),
          );
        if (entry.access === "required" && !entry.granted) {
          expect(response.status).toBe(401);
        } else if (entry.expected.ok) {
          expect(response.status).toBe(200);
          await expect(response.json()).resolves.toEqual(entry.expected.value);
        } else {
          expect(response.status).toBe(400);
        }
      }),
    );
  });
});
