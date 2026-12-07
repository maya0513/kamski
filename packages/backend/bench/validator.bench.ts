import { bench, group, run } from "mitata";
import { v } from "../src/validation/validator-composite.ts";

/**
 * バリデータ単体のベンチ：dispatcher の関所（入力検証と応答検査）は
 * どちらもこの run を通る。平らなオブジェクト、入れ子＋配列、union、
 * 失敗時（issues の組み立て）の4つの形を見る。
 */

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

group("validator", () => {
  bench("validate flat object (ok)", () => flatBody.run(flatValue));
  bench("validate nested object + array x10 (ok)", () => nested.run(nestedValue));
  bench("validate union (3rd alternative)", () => unionSchema.run(42));
  bench("validate flat object (failure, issues)", () => badBody.run({ age: -1 }));
  bench("standard validate flat object (ok)", () => flatBody["~standard"].validate(flatValue));
});

await run();
