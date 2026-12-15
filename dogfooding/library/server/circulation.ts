import type { Book, Role } from "./data.ts";

export const LOAN_DAYS = 14;
export const RENEWAL_DAYS = 7;
export const MAX_RENEWALS = 2;
export const MAX_ACTIVE_LOANS = 5;
export const MAX_RESERVATIONS = 3;
export const HOLD_DAYS = 3;
export const FINE_PER_DAY_YEN = 20;
export const FINE_CAP_YEN = 1000;
export const LOST_FEE_YEN = 2000;

export type LoanStatus = "active" | "lost" | "returned";
export type ReservationStatus = "cancelled" | "fulfilled" | "ready" | "waiting";

export interface Loan {
  bookSlug: string;
  borrowedAt: string;
  dueAt: string;
  fineYen: number;
  id: string;
  renewals: number;
  returnedAt: string | null;
  status: LoanStatus;
  userId: string;
}

export interface Reservation {
  bookSlug: string;
  id: string;
  placedAt: string;
  readyUntil: string | null;
  status: ReservationStatus;
  userId: string;
}

export interface CirculationState {
  counters: { loanSeq: number; reservationSeq: number };
  loans: Loan[];
  reservations: Reservation[];
}

export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((end - start) / 86_400_000);
}

export function activeLoans(state: CirculationState, userId?: string): Loan[] {
  return state.loans.filter(
    (loan) => loan.status === "active" && (userId === undefined || loan.userId === userId),
  );
}

export function openReservations(state: CirculationState, userId?: string): Reservation[] {
  return state.reservations.filter(
    (reservation) =>
      (reservation.status === "waiting" || reservation.status === "ready") &&
      (userId === undefined || reservation.userId === userId),
  );
}

export function availableCopies(state: CirculationState, book: Book): number {
  const unavailable = state.loans.filter(
    (loan) => loan.bookSlug === book.slug && loan.status !== "returned",
  ).length;
  const held = state.reservations.filter(
    (reservation) => reservation.bookSlug === book.slug && reservation.status === "ready",
  ).length;
  return book.copies - unavailable - held;
}

export function queueLength(state: CirculationState, bookSlug: string): number {
  return state.reservations.filter(
    (reservation) => reservation.bookSlug === bookSlug && reservation.status === "waiting",
  ).length;
}

function promoteNext(state: CirculationState, bookSlug: string, today: string): void {
  const next = state.reservations.find(
    (reservation) => reservation.bookSlug === bookSlug && reservation.status === "waiting",
  );
  if (next !== undefined) {
    next.status = "ready";
    next.readyUntil = addDays(today, HOLD_DAYS);
  }
}

export function sweepExpiredHolds(state: CirculationState, today: string): void {
  for (const reservation of state.reservations) {
    if (
      reservation.status === "ready" &&
      reservation.readyUntil !== null &&
      reservation.readyUntil < today
    ) {
      reservation.status = "cancelled";
      promoteNext(state, reservation.bookSlug, today);
    }
  }
}

export function overdueDays(loan: Loan, today: string): number {
  if (loan.status !== "active" || loan.dueAt >= today) {
    return 0;
  }
  return daysBetween(loan.dueAt, today);
}

export function fineFor(days: number): number {
  return Math.min(days * FINE_PER_DAY_YEN, FINE_CAP_YEN);
}

export type CirculationResult<T> =
  | { ok: true; value: T }
  | { error: string; ok: false; status: number };

function fail<T>(status: number, error: string): CirculationResult<T> {
  return { error, ok: false, status };
}

function findBook(catalog: Book[], slug: string): CirculationResult<Book> {
  const book = catalog.find((entry) => entry.slug === slug);
  return book === undefined ? fail(404, "book_not_found") : { ok: true, value: book };
}

function findLoan(state: CirculationState, loanId: string): CirculationResult<Loan> {
  const loan = state.loans.find((entry) => entry.id === loanId);
  return loan === undefined ? fail(404, "loan_not_found") : { ok: true, value: loan };
}


export function borrowBook(
  state: CirculationState,
  catalog: Book[],
  userId: string,
  slug: string,
  today: string,
): CirculationResult<Loan> {
  sweepExpiredHolds(state, today);
  const found = findBook(catalog, slug);
  if (!found.ok) {
    return found;
  }
  const book = found.value;
  if (activeLoans(state, userId).some((loan) => loan.bookSlug === slug)) {
    return fail(409, "already_on_loan");
  }
  if (activeLoans(state, userId).length >= MAX_ACTIVE_LOANS) {
    return fail(409, "loan_limit_reached");
  }
  const hold = state.reservations.find(
    (reservation) =>
      reservation.bookSlug === slug &&
      reservation.userId === userId &&
      reservation.status === "ready",
  );
  if (hold === undefined && (availableCopies(state, book) <= 0 || queueLength(state, slug) > 0)) {
    return fail(409, "not_available");
  }
  if (hold !== undefined) {
    hold.status = "fulfilled";
  }
  state.counters.loanSeq += 1;
  const loan: Loan = {
    bookSlug: slug,
    borrowedAt: today,
    dueAt: addDays(today, LOAN_DAYS),
    fineYen: 0,
    id: `loan-${state.counters.loanSeq}`,
    renewals: 0,
    returnedAt: null,
    status: "active",
    userId,
  };
  state.loans.push(loan);
  return { ok: true, value: loan };
}

export function reserveBook(
  state: CirculationState,
  catalog: Book[],
  userId: string,
  slug: string,
  today: string,
): CirculationResult<{ position: number; reservation: Reservation }> {
  sweepExpiredHolds(state, today);
  const found = findBook(catalog, slug);
  if (!found.ok) {
    return found;
  }
  const book = found.value;
  if (activeLoans(state, userId).some((loan) => loan.bookSlug === slug)) {
    return fail(409, "already_on_loan");
  }
  if (openReservations(state, userId).some((reservation) => reservation.bookSlug === slug)) {
    return fail(409, "already_reserved");
  }
  if (openReservations(state, userId).length >= MAX_RESERVATIONS) {
    return fail(409, "reservation_limit_reached");
  }
  if (availableCopies(state, book) > 0 && queueLength(state, slug) === 0) {
    return fail(409, "available_to_borrow");
  }
  state.counters.reservationSeq += 1;
  const reservation: Reservation = {
    bookSlug: slug,
    id: `reservation-${state.counters.reservationSeq}`,
    placedAt: today,
    readyUntil: null,
    status: "waiting",
    userId,
  };
  state.reservations.push(reservation);
  return { ok: true, value: { position: queueLength(state, slug), reservation } };
}

export interface Actor {
  role: Role;
  userId: string;
}

export function returnLoan(
  state: CirculationState,
  actor: Actor,
  loanId: string,
  today: string,
): CirculationResult<Loan> {
  sweepExpiredHolds(state, today);
  const found = findLoan(state, loanId);
  if (!found.ok) {
    return found;
  }
  const loan = found.value;
  if (loan.userId !== actor.userId && actor.role !== "librarian") {
    return fail(403, "forbidden");
  }
  if (loan.status !== "active") {
    return fail(409, "loan_not_active");
  }
  loan.fineYen = fineFor(overdueDays(loan, today));
  loan.returnedAt = today;
  loan.status = "returned";
  promoteNext(state, loan.bookSlug, today);
  return { ok: true, value: loan };
}

export function renewLoan(
  state: CirculationState,
  userId: string,
  loanId: string,
  today: string,
): CirculationResult<Loan> {
  sweepExpiredHolds(state, today);
  const found = findLoan(state, loanId);
  if (!found.ok) {
    return found;
  }
  const loan = found.value;
  if (loan.userId !== userId) {
    return fail(403, "forbidden");
  }
  if (loan.status !== "active") {
    return fail(409, "loan_not_active");
  }
  if (overdueDays(loan, today) > 0) {
    return fail(409, "loan_overdue");
  }
  if (loan.renewals >= MAX_RENEWALS) {
    return fail(409, "renewal_limit_reached");
  }
  const wanted = state.reservations.some(
    (reservation) =>
      reservation.bookSlug === loan.bookSlug &&
      reservation.userId !== userId &&
      (reservation.status === "waiting" || reservation.status === "ready"),
  );
  if (wanted) {
    return fail(409, "reserved_by_another_member");
  }
  loan.dueAt = addDays(loan.dueAt, RENEWAL_DAYS);
  loan.renewals += 1;
  return { ok: true, value: loan };
}

export function cancelReservation(
  state: CirculationState,
  userId: string,
  reservationId: string,
  today: string,
): CirculationResult<Reservation> {
  sweepExpiredHolds(state, today);
  const reservation = state.reservations.find((entry) => entry.id === reservationId);
  if (reservation === undefined) {
    return fail(404, "reservation_not_found");
  }
  if (reservation.userId !== userId) {
    return fail(403, "forbidden");
  }
  if (reservation.status !== "waiting" && reservation.status !== "ready") {
    return fail(409, "reservation_not_open");
  }
  const wasReady = reservation.status === "ready";
  reservation.status = "cancelled";
  if (wasReady) {
    promoteNext(state, reservation.bookSlug, today);
  }
  return { ok: true, value: reservation };
}

export function markLoanLost(
  state: CirculationState,
  loanId: string,
  today: string,
): CirculationResult<Loan> {
  sweepExpiredHolds(state, today);
  const found = findLoan(state, loanId);
  if (!found.ok) {
    return found;
  }
  const loan = found.value;
  if (loan.status !== "active") {
    return fail(409, "loan_not_active");
  }
  loan.fineYen = fineFor(overdueDays(loan, today)) + LOST_FEE_YEN;
  loan.status = "lost";
  return { ok: true, value: loan };
}
