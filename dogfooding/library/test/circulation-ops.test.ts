import { describe, expect, it } from "vitest";
import {
  availableCopies,
  cancelReservation,
  markLoanLost,
  queueLength,
  renewLoan,
  reserveBook,
  returnLoan,
  sweepExpiredHolds,
  type Reservation,
} from "../server/circulation.ts";
import { seedCirculation } from "../server/circulation-seed.ts";
import { books } from "../server/data.ts";
import { bookBySlug, FIXED_TODAY } from "./test-helpers.ts";

describe("returnLoan", () => {
  it("returns an overdue loan with a fine and promotes the queue", () => {
    const state = seedCirculation(FIXED_TODAY);
    const result = returnLoan(state, { role: "member", userId: "u-mina" }, "loan-1", FIXED_TODAY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.fineYen).toBe(120);
      expect(result.value.returnedAt).toBe(FIXED_TODAY);
    }
    expect(state.reservations[0]?.status).toBe("ready");
    expect(state.reservations[0]?.readyUntil).toBe("2026-12-16");
    expect(availableCopies(state, bookBySlug("the-last-ferry"))).toBe(0);
  });

  it("lets a librarian return another member's loan on time", () => {
    const state = seedCirculation(FIXED_TODAY);
    const result = returnLoan(
      state,
      { role: "librarian", userId: "u-librarian" },
      "loan-2",
      FIXED_TODAY,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.fineYen).toBe(0);
    }
    expect(state.reservations[1]?.status).toBe("ready");
  });

  it("rejects unknown, other members', and closed loans", () => {
    const state = seedCirculation(FIXED_TODAY);
    expect(returnLoan(state, { role: "member", userId: "u-mina" }, "loan-99", FIXED_TODAY)).toEqual(
      {
        error: "loan_not_found",
        ok: false,
        status: 404,
      },
    );
    expect(returnLoan(state, { role: "member", userId: "u-theo" }, "loan-1", FIXED_TODAY)).toEqual({
      error: "forbidden",
      ok: false,
      status: 403,
    });
    expect(returnLoan(state, { role: "member", userId: "u-theo" }, "loan-4", FIXED_TODAY)).toEqual({
      error: "loan_not_active",
      ok: false,
      status: 409,
    });
  });
});

describe("renewLoan", () => {
  it("extends the due date by seven days", () => {
    const state = seedCirculation(FIXED_TODAY);
    const result = renewLoan(state, "u-mina", "loan-3", FIXED_TODAY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.dueAt).toBe("2026-12-21");
      expect(result.value.renewals).toBe(2);
    }
  });

  it("rejects unknown, other members', closed, overdue, capped, and wanted loans", () => {
    const state = seedCirculation(FIXED_TODAY);
    expect(renewLoan(state, "u-mina", "loan-99", FIXED_TODAY)).toEqual({
      error: "loan_not_found",
      ok: false,
      status: 404,
    });
    expect(renewLoan(state, "u-theo", "loan-3", FIXED_TODAY)).toEqual({
      error: "forbidden",
      ok: false,
      status: 403,
    });
    expect(renewLoan(state, "u-theo", "loan-4", FIXED_TODAY)).toEqual({
      error: "loan_not_active",
      ok: false,
      status: 409,
    });
    expect(renewLoan(state, "u-mina", "loan-1", FIXED_TODAY)).toEqual({
      error: "loan_overdue",
      ok: false,
      status: 409,
    });
    expect(renewLoan(state, "u-mina", "loan-3", FIXED_TODAY).ok).toBe(true);
    expect(renewLoan(state, "u-mina", "loan-3", FIXED_TODAY)).toEqual({
      error: "renewal_limit_reached",
      ok: false,
      status: 409,
    });
    expect(renewLoan(state, "u-theo", "loan-2", FIXED_TODAY)).toEqual({
      error: "reserved_by_another_member",
      ok: false,
      status: 409,
    });
    const held = seedCirculation(FIXED_TODAY);
    const reservation = held.reservations[1] as Reservation;
    reservation.status = "ready";
    reservation.readyUntil = "2026-12-16";
    expect(renewLoan(held, "u-theo", "loan-2", FIXED_TODAY)).toEqual({
      error: "reserved_by_another_member",
      ok: false,
      status: 409,
    });
  });
});

describe("cancelReservation and hold expiry", () => {
  it("cancels a waiting reservation", () => {
    const state = seedCirculation(FIXED_TODAY);
    const result = cancelReservation(state, "u-theo", "reservation-1", FIXED_TODAY);
    expect(result.ok).toBe(true);
    expect(queueLength(state, "the-last-ferry")).toBe(0);
  });

  it("cancelling a ready hold promotes the next in queue", () => {
    const state = seedCirculation(FIXED_TODAY);
    expect(reserveBook(state, books, "u-theo", "a-study-in-dust", FIXED_TODAY).ok).toBe(true);
    const result = cancelReservation(state, "u-mina", "reservation-3", FIXED_TODAY);
    expect(result.ok).toBe(true);
    const promoted = state.reservations.find(
      (entry) => entry.bookSlug === "a-study-in-dust" && entry.userId === "u-theo",
    );
    expect(promoted?.status).toBe("ready");
    expect(promoted?.readyUntil).toBe("2026-12-16");
  });

  it("rejects unknown, other members', and closed reservations", () => {
    const state = seedCirculation(FIXED_TODAY);
    expect(cancelReservation(state, "u-mina", "reservation-99", FIXED_TODAY)).toEqual({
      error: "reservation_not_found",
      ok: false,
      status: 404,
    });
    expect(cancelReservation(state, "u-mina", "reservation-1", FIXED_TODAY)).toEqual({
      error: "forbidden",
      ok: false,
      status: 403,
    });
    expect(cancelReservation(state, "u-theo", "reservation-1", FIXED_TODAY).ok).toBe(true);
    expect(cancelReservation(state, "u-theo", "reservation-1", FIXED_TODAY)).toEqual({
      error: "reservation_not_open",
      ok: false,
      status: 409,
    });
  });

  it("expires ready holds after their pickup window and promotes the queue", () => {
    const state = seedCirculation(FIXED_TODAY);
    expect(reserveBook(state, books, "u-theo", "a-study-in-dust", FIXED_TODAY).ok).toBe(true);
    sweepExpiredHolds(state, "2026-12-15");
    expect(state.reservations[2]?.status).toBe("ready");
    sweepExpiredHolds(state, "2026-12-16");
    expect(state.reservations[2]?.status).toBe("cancelled");
    const promoted = state.reservations.find(
      (entry) => entry.bookSlug === "a-study-in-dust" && entry.userId === "u-theo",
    );
    expect(promoted?.status).toBe("ready");
    expect(promoted?.readyUntil).toBe("2026-12-19");
    sweepExpiredHolds(state, "2026-12-16");
    expect(promoted?.status).toBe("ready");
  });
});

describe("markLoanLost", () => {
  it("charges the overdue fine plus the replacement fee and keeps the copy out", () => {
    const state = seedCirculation(FIXED_TODAY);
    const result = markLoanLost(state, "loan-1", FIXED_TODAY);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.fineYen).toBe(2120);
      expect(result.value.status).toBe("lost");
    }
    expect(availableCopies(state, bookBySlug("the-last-ferry"))).toBe(0);
    expect(state.reservations[0]?.status).toBe("waiting");
  });

  it("rejects unknown and closed loans", () => {
    const state = seedCirculation(FIXED_TODAY);
    expect(markLoanLost(state, "loan-99", FIXED_TODAY)).toEqual({
      error: "loan_not_found",
      ok: false,
      status: 404,
    });
    expect(markLoanLost(state, "loan-4", FIXED_TODAY)).toEqual({
      error: "loan_not_active",
      ok: false,
      status: 409,
    });
  });
});
