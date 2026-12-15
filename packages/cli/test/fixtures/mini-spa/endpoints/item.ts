import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { items } from "../data.ts";
import { itemOutput } from "./items.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: { 404: v.object({ error: v.literal("item_not_found") }) },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: itemOutput,
    path: "/api/items/[id]",
  },
  (input) => {
    const item = items.find((entry) => entry.id === input.params.id);
    if (item === undefined) {
      return json(404, { error: "item_not_found" });
    }
    return item;
  },
);
