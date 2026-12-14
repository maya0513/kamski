import { addDays, type CirculationState } from "./circulation.server.ts";

export function seedCirculation(today: string): CirculationState {
  return {
    counters: { loanSeq: 4, reservationSeq: 3 },
    loans: [
      {
        bookSlug: "the-last-ferry",
        borrowedAt: addDays(today, -20),
        dueAt: addDays(today, -6),
        fineYen: 0,
        id: "loan-1",
        renewals: 0,
        returnedAt: null,
        status: "active",
        userId: "u-mina",
      },
      {
        bookSlug: "orbit-of-bees",
        borrowedAt: addDays(today, -3),
        dueAt: addDays(today, 11),
        fineYen: 0,
        id: "loan-2",
        renewals: 0,
        returnedAt: null,
        status: "active",
        userId: "u-theo",
      },
      {
        bookSlug: "salt-and-cedar",
        borrowedAt: addDays(today, -13),
        dueAt: addDays(today, 1),
        fineYen: 0,
        id: "loan-3",
        renewals: 1,
        returnedAt: null,
        status: "active",
        userId: "u-mina",
      },
      {
        bookSlug: "pond-life",
        borrowedAt: addDays(today, -30),
        dueAt: addDays(today, -16),
        fineYen: 40,
        id: "loan-4",
        renewals: 0,
        returnedAt: addDays(today, -14),
        status: "returned",
        userId: "u-theo",
      },
    ],
    reservations: [
      {
        bookSlug: "the-last-ferry",
        id: "reservation-1",
        placedAt: addDays(today, -2),
        readyUntil: null,
        status: "waiting",
        userId: "u-theo",
      },
      {
        bookSlug: "orbit-of-bees",
        id: "reservation-2",
        placedAt: addDays(today, -1),
        readyUntil: null,
        status: "waiting",
        userId: "u-mina",
      },
      {
        bookSlug: "a-study-in-dust",
        id: "reservation-3",
        placedAt: addDays(today, -4),
        readyUntil: addDays(today, 2),
        status: "ready",
        userId: "u-mina",
      },
    ],
  };
}
