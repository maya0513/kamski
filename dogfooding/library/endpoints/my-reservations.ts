import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { sweepExpiredHolds } from "../server/circulation.ts";
import { reservationOutput, reservationView } from "../server/circulation-views.ts";
import { sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement] },
    method: "GET",
    output: v.object({ items: v.array(reservationOutput), total: v.number() }),
    path: "/api/my/reservations",
  },
  (_input, ctx: Readonly<AppCtx>, [session]) => {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const items = ctx.circulation.reservations
      .filter((reservation) => reservation.userId === session.data.userId)
      .map((reservation) => reservationView(ctx.circulation, reservation, ctx.books));
    return { items, total: items.length };
  },
);
