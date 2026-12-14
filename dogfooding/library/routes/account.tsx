import { definePage, type LoadContext, type PageProps, redirect } from "@kamski-js/frontend";
import { sweepExpiredHolds } from "../server/circulation.ts";
import { loanView, reservationView } from "../server/circulation-views.ts";
import LoanActions from "../islands/LoanActions.tsx";
import ReservationActions from "../islands/ReservationActions.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  async load({ ctx, request }: LoadContext<AppCtx>) {
    const guard = await ctx.sessions.requireSession(request, "/login");
    if (!guard.ok) {
      return redirect(guard.redirectTo);
    }
    sweepExpiredHolds(ctx.circulation, ctx.today());
    const userId = guard.session.data.userId;
    return {
      loans: ctx.circulation.loans
        .filter((loan) => loan.userId === userId)
        .map((loan) => loanView(loan, ctx.books, ctx.today())),
      name: guard.session.data.name,
      reservations: ctx.circulation.reservations
        .filter((reservation) => reservation.userId === userId)
        .map((reservation) => reservationView(ctx.circulation, reservation, ctx.books)),
      role: guard.session.data.role,
    };
  },
});

export default function Account(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>My loans</h1>
      <p>
        Signed in as {props.name} ({props.role}).
      </p>
      <h2>Loans</h2>
      {props.loans.length === 0 ? (
        <p>
          No loans yet. Find something on the <a href="/books">shelves</a>.
        </p>
      ) : (
        <ul>
          {props.loans.map((loan) => (
            <li key={loan.id}>
              <a href={`/books/${loan.bookSlug}`}>{loan.bookTitle}</a> — {loan.status}, borrowed{" "}
              {loan.borrowedAt}, due {loan.dueAt}
              {loan.daysOverdue > 0
                ? `, ${loan.daysOverdue} days overdue (fine so far ¥${loan.fineYen})`
                : ""}
              {loan.returnedAt === null ? "" : `, returned ${loan.returnedAt}`}
              {loan.status === "active" || loan.status === "overdue" ? (
                <>
                  {" "}
                  <LoanActions desk={false} loanId={loan.id} />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <h2>Reservations</h2>
      {props.reservations.length === 0 ? (
        <p>No reservations.</p>
      ) : (
        <ul>
          {props.reservations.map((reservation) => (
            <li key={reservation.id}>
              <a href={`/books/${reservation.bookSlug}`}>{reservation.bookTitle}</a> —{" "}
              {reservation.status}
              {reservation.status === "waiting" ? `, number ${reservation.position} in queue` : ""}
              {reservation.status === "ready"
                ? `, held at the desk until ${reservation.readyUntil}`
                : ""}
              {reservation.status === "waiting" || reservation.status === "ready" ? (
                <>
                  {" "}
                  <ReservationActions reservationId={reservation.id} />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
