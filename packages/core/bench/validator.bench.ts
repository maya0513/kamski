import { bench, group, run } from "mitata";
import { v } from "../src/validation/composite.ts";

const flatBody = v.object({
  age: v.number({ int: true, min: 0 }),
  name: v.string({ minLength: 1 }),
});
const flatValue = { age: 36, name: "Ada" };

const item = v.object({
  id: v.number({ int: true }),
  label: v.string(),
  price: v.number({ min: 0 }),
});
const nested = v.object({
  items: v.array(item),
  note: v.optional(v.string()),
  total: v.number(),
});
const nestedValue = {
  items: Array.from({ length: 10 }, (_, i) => ({ id: i, label: `item-${i}`, price: i * 100 })),
  total: 4500,
};

const unionSchema = v.union([v.literal("ok"), v.literal("ng"), v.number()]);
const badBody = v.object({
  age: v.number({ int: true, min: 0 }),
  name: v.string({ minLength: 1 }),
});

const cappedArray = v.array(v.number());
const cappedValue = Array.from({ length: 500 }, () => "x");
const cappedShape: Record<string, ReturnType<typeof v.string>> = {};
const cappedObjectValue: Record<string, number> = {};
for (let i = 0; i < 120; i += 1) {
  cappedShape[`field-${i}`] = v.string();
  cappedObjectValue[`field-${i}`] = i;
}
const cappedObject = v.object(cappedShape);
const fileSchema = v.file({
  maxSize: 1_000_000,
  types: [
    "application/pdf",
    "image/gif",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/csv",
    "text/plain",
    "video/mp4",
  ],
});
const fileValue = new File(["x"], "photo.png", { type: "image/png" });

group("validator", () => {
  bench("validate flat object (ok)", () => flatBody.run(flatValue));
  bench("validate nested object + array x10 (ok)", () => nested.run(nestedValue));
  bench("validate union (3rd alternative)", () => unionSchema.run(42));
  bench("validate flat object (failure, issues)", () => badBody.run({ age: -1 }));
  bench("standard validate flat object (ok)", () => flatBody["~standard"].validate(flatValue));
  bench("validate array failure (500 items, issue cap)", () => cappedArray.run(cappedValue));
  bench("validate object failure (120 fields, issue cap)", () =>
    cappedObject.run(cappedObjectValue));
  bench("validate file (8 declared types)", () => fileSchema.run(fileValue));
});

await run();
