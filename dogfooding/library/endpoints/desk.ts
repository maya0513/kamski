import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { librarianRequirement, sessionRequirement } from "../server/auth.ts";
import {
  activeLoans,
  openReservations,
  overdueDays,
  sweepExpiredHolds,
} from "../server/circulation.ts";
import {
  loanOutput,
  loanView,
  reservationOutput,
  reservationView,
} from "../server/circulation-views.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, librarianRequirement] },
    method: "GET",
    output: v.object({
      activeLoans: v.number(),
      loans: v.array(loanOutput),
      openReservations: v.number(),
      overdueLoans: v.number(),
      reservations: v.array(reservationOutput),
    }),
    path: "/api/desk",
  },
  (_input, ctx: Readonly<AppCtx>) => {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const loans = activeLoans(ctx.circulation);
    const reservations = openReservations(ctx.circulation);
    return {
      activeLoans: loans.length,
      loans: loans.map((loan) => loanView(loan, ctx.books, ctx.today())),
      openReservations: reservations.length,
      overdueLoans: loans.filter((loan) => overdueDays(loan, ctx.today()) > 0).length,
      reservations: reservations.map((reservation) =>
        reservationView(ctx.circulation, reservation, ctx.books),
      ),
    };
  },
);
