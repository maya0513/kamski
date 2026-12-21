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
import { noticeCounts, overdueNoticeOutput, overdueNoticeViews } from "../server/notifications.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, librarianRequirement] },
    method: "GET",
    output: v.object({
      activeLoans: v.number(),
      cancelledNotices: v.number(),
      failedNotices: v.number(),
      loans: v.array(loanOutput),
      notices: v.array(overdueNoticeOutput),
      openReservations: v.number(),
      overdueLoans: v.number(),
      pendingNotices: v.number(),
      reservations: v.array(reservationOutput),
      sentNotices: v.number(),
    }),
    path: "/api/desk",
  },
  async (_input, ctx: Readonly<AppCtx>) => {
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const loans = activeLoans(ctx.circulation);
    const reservations = openReservations(ctx.circulation);
    const notices = await overdueNoticeViews(ctx.outbox, ctx.notices, ctx.circulation, ctx.books);
    const counts = noticeCounts(notices);
    return {
      activeLoans: loans.length,
      cancelledNotices: counts.cancelled,
      failedNotices: counts.failed,
      loans: loans.map((loan) => loanView(loan, ctx.books, ctx.today())),
      notices,
      openReservations: reservations.length,
      overdueLoans: loans.filter((loan) => overdueDays(loan, ctx.today()) > 0).length,
      pendingNotices: counts.pending,
      reservations: reservations.map((reservation) =>
        reservationView(ctx.circulation, reservation, ctx.books),
      ),
      sentNotices: counts.sent,
    };
  },
);
