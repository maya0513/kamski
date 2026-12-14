import { describe, expect, it } from "vitest";
import {
  activeLoans,
  addDays,
  availableCopies,
  borrowBook,
  daysBetween,
  fineFor,
  openReservations,
  overdueDays,
  queueLength,
  reserveBook,
  todayIso,
  type CirculationState,
  type Loan,
  type Reservation,
} from "../server/circulation.ts";
import { seedCirculation } from "../server/circulation-seed.ts";
import { loanView, reservationView } from "../server/circulation-views.ts";
import { books } from "../server/data.ts";

const TODAY = "2026-12-13";

function book(slug: string) {
  const found = books.find((entry) => entry.slug === slug);
  if (found === undefined) {
    throw new Error(`unknown book ${slug}`);
  }
  return found;
}

describe("date helpers", () => {
  it("formats today and moves across month and year boundaries", () => {
    expect(todayIso(new Date("2026-12-13T23:59:00Z"))).toBe("2026-12-13");
    expect(addDays("2026-12-13", 14)).toBe("2026-12-27");
    expect(addDays("2026-12-25", 14)).toBe("2027-01-08");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-13", "2026-12-27")).toBe(14);
    expect(daysBetween("2026-12-27", "2026-12-13")).toBe(-14);
  });

  it("caps fines", () => {
    expect(fineFor(0)).toBe(0);
    expect(fineFor(6)).toBe(120);
    expect(fineFor(100)).toBe(1000);
  });
});

describe("seed circulation", () => {
  it("seeds overdue, current, returned, waiting, and ready state relative to today", () => {
    const state = seedCirculation(TODAY);
    expect(activeLoans(state)).toHaveLength(3);
    expect(activeLoans(state, "u-mina")).toHaveLength(2);
    expect(openReservations(state)).toHaveLength(3);
    expect(openReservations(state, "u-theo")).toHaveLength(1);
    expect(availableCopies(state, book("the-last-ferry"))).toBe(0);
    expect(availableCopies(state, book("a-study-in-dust"))).toBe(0);
    expect(availableCopies(state, book("salt-and-cedar"))).toBe(2);
    expect(queueLength(state, "the-last-ferry")).toBe(1);
    expect(queueLength(state, "salt-and-cedar")).toBe(0);
    const overdue = state.loans[0] as Loan;
    expect(overdueDays(overdue, TODAY)).toBe(6);
    expect(overdueDays(state.loans[1] as Loan, TODAY)).toBe(0);
    expect(overdueDays(state.loans[3] as Loan, TODAY)).toBe(0);
  });

  it("renders loan and reservation views with derived status and position", () => {
    const state = seedCirculation(TODAY);
    const overdue = loanView(state.loans[0] as Loan, books, TODAY);
    expect(overdue.status).toBe("overdue");
    expect(overdue.daysOverdue).toBe(6);
    expect(overdue.fineYen).toBe(120);
    expect(overdue.bookTitle).toBe("The Last Ferry");
    const returned = loanView(state.loans[3] as Loan, books, TODAY);
    expect(returned.status).toBe("returned");
    expect(returned.fineYen).toBe(40);
    const waiting = reservationView(state, state.reservations[0] as Reservation, books);
    expect(waiting.position).toBe(1);
    const ready = reservationView(state, state.reservations[2] as Reservation, books);
    expect(ready.position).toBe(0);
    expect(ready.readyUntil).toBe("2026-12-15");
    const orphan: Loan = { ...(state.loans[0] as Loan), bookSlug: "gone" };
    expect(loanView(orphan, books, TODAY).bookTitle).toBe("gone");
    const orphanReservation: Reservation = {
      ...(state.reservations[0] as Reservation),
      bookSlug: "gone",
    };
    expect(reservationView(state, orphanReservation, books).bookTitle).toBe("gone");
  });
});

describe("borrowBook", () => {
  it("borrows an available copy for fourteen days", () => {
    const state = seedCirculation(TODAY);
    const result = borrowBook(state, books, "u-theo", "salt-and-cedar", TODAY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe("loan-5");
      expect(result.value.dueAt).toBe("2026-12-27");
    }
    expect(availableCopies(state, book("salt-and-cedar"))).toBe(1);
  });

  it("fulfills a ready hold even when no copy is on the shelf", () => {
    const state = seedCirculation(TODAY);
    const result = borrowBook(state, books, "u-mina", "a-study-in-dust", TODAY);
    expect(result.ok).toBe(true);
    expect(state.reservations[2]?.status).toBe("fulfilled");
    expect(availableCopies(state, book("a-study-in-dust"))).toBe(0);
  });

  it("rejects unknown books, double loans, unavailable copies, and queues", () => {
    const state = seedCirculation(TODAY);
    expect(borrowBook(state, books, "u-mina", "nope", TODAY)).toEqual({
      error: "book_not_found",
      ok: false,
      status: 404,
    });
    expect(borrowBook(state, books, "u-mina", "the-last-ferry", TODAY)).toEqual({
      error: "already_on_loan",
      ok: false,
      status: 409,
    });
    expect(borrowBook(state, books, "u-librarian", "the-last-ferry", TODAY)).toEqual({
      error: "not_available",
      ok: false,
      status: 409,
    });
    const queued: CirculationState = {
      counters: { loanSeq: 0, reservationSeq: 1 },
      loans: [],
      reservations: [
        {
          bookSlug: "salt-and-cedar",
          id: "reservation-1",
          placedAt: TODAY,
          readyUntil: null,
          status: "waiting",
          userId: "u-theo",
        },
      ],
    };
    expect(borrowBook(queued, books, "u-mina", "salt-and-cedar", TODAY)).toEqual({
      error: "not_available",
      ok: false,
      status: 409,
    });
  });

  it("enforces the active loan limit", () => {
    const state = seedCirculation(TODAY);
    for (const slug of ["winter-harbor", "the-missing-manuscript", "the-garden-ship"]) {
      expect(borrowBook(state, books, "u-mina", slug, TODAY).ok).toBe(true);
    }
    expect(borrowBook(state, books, "u-mina", "slow-roads", TODAY)).toEqual({
      error: "loan_limit_reached",
      ok: false,
      status: 409,
    });
  });
});

describe("reserveBook", () => {
  it("queues behind existing reservations with a position", () => {
    const state = seedCirculation(TODAY);
    const result = reserveBook(state, books, "u-librarian", "the-last-ferry", TODAY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.position).toBe(2);
      expect(result.value.reservation.id).toBe("reservation-4");
    }
  });

  it("rejects unknown, on-loan, duplicate, and on-the-shelf reservations", () => {
    const state = seedCirculation(TODAY);
    expect(reserveBook(state, books, "u-mina", "nope", TODAY)).toEqual({
      error: "book_not_found",
      ok: false,
      status: 404,
    });
    expect(reserveBook(state, books, "u-mina", "the-last-ferry", TODAY)).toEqual({
      error: "already_on_loan",
      ok: false,
      status: 409,
    });
    expect(reserveBook(state, books, "u-theo", "the-last-ferry", TODAY)).toEqual({
      error: "already_reserved",
      ok: false,
      status: 409,
    });
    expect(reserveBook(state, books, "u-theo", "salt-and-cedar", TODAY)).toEqual({
      error: "available_to_borrow",
      ok: false,
      status: 409,
    });
  });

  it("enforces the reservation limit", () => {
    const state = seedCirculation(TODAY);
    expect(reserveBook(state, books, "u-mina", "a-study-in-dust", TODAY)).toEqual({
      error: "already_reserved",
      ok: false,
      status: 409,
    });
    expect(reserveBook(state, books, "u-theo", "a-study-in-dust", TODAY).ok).toBe(true);
    expect(borrowBook(state, books, "u-librarian", "pond-life", TODAY).ok).toBe(true);
    expect(reserveBook(state, books, "u-theo", "pond-life", TODAY).ok).toBe(true);
    expect(borrowBook(state, books, "u-librarian", "the-railway-atlas", TODAY).ok).toBe(true);
    expect(reserveBook(state, books, "u-theo", "the-railway-atlas", TODAY)).toEqual({
      error: "reservation_limit_reached",
      ok: false,
      status: 409,
    });
  });
});
