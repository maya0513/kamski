import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { csrfRequirement, librarianRequirement, sessionRequirement } from "../server/auth.ts";
import { booksTag } from "../server/cache-tags.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, librarianRequirement] },
    invalidates: [booksTag],
    method: "POST",
    output: v.object({ ok: v.literal(true), tag: v.literal("books") }),
    path: "/api/admin/cache/invalidate",
  },
  () => ({ ok: true as const, tag: "books" as const }),
);
