import { definePage, redirect, type LoadContext, type PageProps } from "@kamski-js/frontend";
import {
  activeLoans,
  openReservations,
  overdueDays,
  sweepExpiredHolds,
} from "../server/circulation.ts";
import { loanView, reservationView } from "../server/circulation-views.ts";
import { noticeCounts, overdueNoticeViews } from "../server/notifications.ts";
import DeskActions from "../islands/DeskActions.tsx";
import LoanActions from "../islands/LoanActions.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  async load({ ctx, request }: LoadContext<AppCtx>) {
    const guard = await ctx.sessions.requireSession(request, "/login");
    if (!guard.ok) {
      return redirect(guard.redirectTo);
    }
    if (guard.session.data.role !== "librarian") {
      return redirect("/");
    }
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const loans = activeLoans(ctx.circulation);
    const userName = (userId: string): string =>
      ctx.users.find((user) => user.id === userId)?.name ?? userId;
    const notices = await overdueNoticeViews(ctx.outbox, ctx.notices, ctx.circulation, ctx.books);
    return {
      loans: loans.map((loan) => ({
        ...loanView(loan, ctx.books, ctx.today()),
        userName: userName(loan.userId),
      })),
      noticeCounts: noticeCounts(notices),
      notices: notices.map((notice) => ({
        ...notice,
        userName: userName(notice.userId),
      })),
      overdue: loans.filter((loan) => overdueDays(loan, ctx.today()) > 0).length,
      reservations: openReservations(ctx.circulation).map((reservation) => ({
        ...reservationView(ctx.circulation, reservation, ctx.books),
        userName: userName(reservation.userId),
      })),
      today: ctx.today(),
    };
  },
});

export default function Desk(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Circulation desk</h1>
      <p>
        Today is {props.today}. {props.loans.length} active loans, {props.overdue} overdue,{" "}
        {props.reservations.length} open reservations.
      </p>
      <h2>Active loans</h2>
      {props.loans.length === 0 ? (
        <p>Nothing is out.</p>
      ) : (
        <ul>
          {props.loans.map((loan) => (
            <li key={loan.id}>
              <a href={`/books/${loan.bookSlug}`}>{loan.bookTitle}</a> — {loan.userName}, due{" "}
              {loan.dueAt}
              {loan.daysOverdue > 0 ? `, ${loan.daysOverdue} days overdue` : ""}{" "}
              <LoanActions desk={true} loanId={loan.id} />
            </li>
          ))}
        </ul>
      )}
      <h2>Reservations</h2>
      {props.reservations.length === 0 ? (
        <p>No open reservations.</p>
      ) : (
        <ul>
          {props.reservations.map((reservation) => (
            <li key={reservation.id}>
              <a href={`/books/${reservation.bookSlug}`}>{reservation.bookTitle}</a> —{" "}
              {reservation.userName}, {reservation.status}
              {reservation.status === "waiting" ? ` number ${reservation.position}` : ""}
              {reservation.status === "ready" ? ` until ${reservation.readyUntil}` : ""}
            </li>
          ))}
        </ul>
      )}
      <h2>Overdue notices</h2>
      <p>
        {props.noticeCounts.pending} pending, {props.noticeCounts.failed} failed,{" "}
        {props.noticeCounts.sent} sent, {props.noticeCounts.cancelled} cancelled.
      </p>
      {props.notices.length === 0 ? (
        <p>No overdue notices in the outbox.</p>
      ) : (
        <ul>
          {props.notices.map((notice) => (
            <li key={notice.id}>
              {notice.bookTitle} — {notice.userName} ({notice.email}), due {notice.dueAt},{" "}
              {notice.status}, {notice.attempts} attempts
              {notice.lastError !== null ? `, last error: ${notice.lastError}` : ""}
            </li>
          ))}
        </ul>
      )}
      <DeskActions />
    </main>
  );
}
