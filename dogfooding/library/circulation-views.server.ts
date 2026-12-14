import { v } from "@kamski-js/backend";
import {
  fineFor,
  overdueDays,
  type CirculationState,
  type Loan,
  type Reservation,
  type ReservationStatus,
} from "./circulation.server.ts";
import type { Book } from "./data.server.ts";

export const loanOutput = v.object({
  bookSlug: v.string(),
  bookTitle: v.string(),
  borrowedAt: v.string(),
  daysOverdue: v.number(),
  dueAt: v.string(),
  fineYen: v.number(),
  id: v.string(),
  renewals: v.number(),
  returnedAt: v.union([v.string(), v.null()]),
  status: v.union([
    v.literal("active"),
    v.literal("lost"),
    v.literal("overdue"),
    v.literal("returned"),
  ]),
  userId: v.string(),
});

export type LoanView = {
  bookSlug: string;
  bookTitle: string;
  borrowedAt: string;
  daysOverdue: number;
  dueAt: string;
  fineYen: number;
  id: string;
  renewals: number;
  returnedAt: string | null;
  status: "active" | "lost" | "overdue" | "returned";
  userId: string;
};

export function loanView(loan: Loan, catalog: Book[], today: string): LoanView {
  const days = overdueDays(loan, today);
  return {
    bookSlug: loan.bookSlug,
    bookTitle: catalog.find((book) => book.slug === loan.bookSlug)?.title ?? loan.bookSlug,
    borrowedAt: loan.borrowedAt,
    daysOverdue: days,
    dueAt: loan.dueAt,
    fineYen: loan.status === "active" ? fineFor(days) : loan.fineYen,
    id: loan.id,
    renewals: loan.renewals,
    returnedAt: loan.returnedAt,
    status: days > 0 ? "overdue" : loan.status,
    userId: loan.userId,
  };
}

export const reservationOutput = v.object({
  bookSlug: v.string(),
  bookTitle: v.string(),
  id: v.string(),
  placedAt: v.string(),
  position: v.number(),
  readyUntil: v.union([v.string(), v.null()]),
  status: v.union([
    v.literal("cancelled"),
    v.literal("fulfilled"),
    v.literal("ready"),
    v.literal("waiting"),
  ]),
  userId: v.string(),
});

export type ReservationView = {
  bookSlug: string;
  bookTitle: string;
  id: string;
  placedAt: string;
  position: number;
  readyUntil: string | null;
  status: ReservationStatus;
  userId: string;
};

export function reservationView(
  state: CirculationState,
  reservation: Reservation,
  catalog: Book[],
): ReservationView {
  const waiting = state.reservations.filter(
    (entry) => entry.bookSlug === reservation.bookSlug && entry.status === "waiting",
  );
  return {
    bookSlug: reservation.bookSlug,
    bookTitle:
      catalog.find((book) => book.slug === reservation.bookSlug)?.title ?? reservation.bookSlug,
    id: reservation.id,
    placedAt: reservation.placedAt,
    position: reservation.status === "waiting" ? waiting.indexOf(reservation) + 1 : 0,
    readyUntil: reservation.readyUntil,
    status: reservation.status,
    userId: reservation.userId,
  };
}
