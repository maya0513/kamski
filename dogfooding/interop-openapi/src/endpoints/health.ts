import { defineEndpoint, v } from "@kamski-js/backend";
import { type AppCtx } from "../books.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ books: v.number({ int: true }), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({ books: ctx.books.length, status: "ok" as const }),
);

