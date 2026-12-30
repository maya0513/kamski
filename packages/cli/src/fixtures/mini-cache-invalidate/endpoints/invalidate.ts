import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { dynamicPageTag, numbersTag } from "../cache-tags.ts";

export default defineEndpoint(
  {
    auth: "public",
    input: {
      body: v.object({ tag: v.union([v.literal("numbers"), v.literal("dynamic:page")]) }),
    },
    invalidates: ({ input }) =>
      input.body.tag === "numbers" ? [numbersTag] : [dynamicPageTag],
    method: "POST",
    output: v.object({ ok: v.literal(true) }),
    path: "/api/invalidate",
  },
  () => ({ ok: true as const }),
);
