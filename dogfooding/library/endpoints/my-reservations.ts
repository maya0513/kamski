import { defineEndpoint, v } from "@kamski-js/backend";
import { sweepExpiredHolds } from "../circulation.server.ts";
import { reservationOutput, reservationView } from "../circulation-views.server.ts";
import { sessionRequirement } from "../auth.server.ts";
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
