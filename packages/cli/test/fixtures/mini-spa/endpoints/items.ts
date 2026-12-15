import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { items } from "../data.ts";

export const itemOutput = v.object({ id: v.string(), name: v.string() });

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ items: v.array(itemOutput) }),
    path: "/api/items",
  },
  () => ({ items }),
);
