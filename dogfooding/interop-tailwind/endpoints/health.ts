import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ books: v.number(), status: v.literal("ok") }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({ books: ctx.books.length, status: "ok" as const }),
);
