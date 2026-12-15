import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { activeLoans, openReservations } from "../server/circulation.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({
      activeLoans: v.number(),
      books: v.number(),
      openReservations: v.number(),
      status: v.literal("ok"),
    }),
    path: "/api/health",
  },
  (_input, ctx: Readonly<AppCtx>) => ({
    activeLoans: activeLoans(ctx.circulation).length,
    books: ctx.books.length,
    openReservations: openReservations(ctx.circulation).length,
    status: "ok" as const,
  }),
);
